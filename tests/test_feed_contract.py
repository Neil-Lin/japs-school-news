"""Every rule in the publishing gate must reject its own kind of bad data."""
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / 'scripts'), str(ROOT / 'tests')]
import update_feed as feed
from feed_contract import content_hash, make_version, validate_school_artifacts, validate_snapshot
from test_feed import CONFIG, existing


def put(key, value):
    return lambda item: item.update({key: value})


class SnapshotRuleTests(unittest.TestCase):
    def errors(self, data):
        return validate_snapshot(CONFIG, data, make_version(CONFIG, data))

    def assert_rejected(self, data, expected):
        errors = self.errors(data)
        self.assertEqual(len(errors), 1, errors)
        self.assertIn(expected, errors[0])

    def test_valid_snapshot_has_no_errors(self):
        self.assertEqual(self.errors(existing()), [])

    def test_each_article_rule_rejects_bad_data(self):
        cases = [
            (put('id', ''), '公告 ID 缺少或重複'),
            (put('title', '  '), '缺少標題'),
            (put('published', None), '發布日期無效'),
            (put('published', '2026-11-15T00:00:00'), '發布日期無效'),
            (put('schools', []), '學校欄位無效'),
            (put('schools', ['博愛國小']), '學校與來源不符'),
            (put('sourceId', 'unknown'), '未知來源 ID'),
            (put('source', '其他分類'), '未知來源 ID 或名稱不符'),
            (put('url', 'javascript:bad()'), 'url 網址無效'),
            (put('sourceUrl', 'https://[bad'), 'sourceUrl 網址無效'),
            (put('siteUrl', 123), 'siteUrl 網址無效'),
            (put('attachments', '計畫.pdf'), 'attachments 必須是陣列'),
            (put('attachments', [' ']), '附件名稱或網址無效'),
            (put('attachments', [{'name': '', 'url': 'https://school.test/a.pdf'}]), '附件名稱或網址無效'),
        ]
        for mutate, expected in cases:
            data = existing()
            article = next(item for item in data['articles'] if item['sourceId'] == 'renai-news')
            mutate(article)
            with self.subTest(expected=expected, article=article):
                # An empty school list also contradicts its source, so check membership here.
                if article['schools'] == []:
                    self.assertTrue(any(expected in error for error in self.errors(data)))
                else:
                    self.assert_rejected(data, expected)

    def test_duplicate_and_non_object_articles_are_rejected(self):
        data = existing()
        data['articles'].append(copy.deepcopy(data['articles'][0]))
        self.assert_rejected(data, '公告 ID 缺少或重複')
        data = existing()
        data['articles'].append('not an article')
        self.assert_rejected(data, '公告必須是物件')

    def test_each_source_status_rule_rejects_bad_data(self):
        cases = [
            (put('consecutiveFailures', -1), '來源連續失敗次數無效'),
            (put('consecutiveFailures', True), '來源連續失敗次數無效'),
            (put('status', 'unknown'), '來源狀態值無效'),
            (put('itemCount', -1), '來源筆數無效'),
            (put('itemCount', True), '來源筆數無效'),
            (put('lastAttemptAt', None), '缺少 lastAttemptAt'),
            (put('lastSuccessfulAt', None), '缺少 lastSuccessfulAt'),
            (put('lastSuccessfulAt', 'yesterday'), 'lastSuccessfulAt 日期無效'),
        ]
        for mutate, expected in cases:
            data = existing()
            mutate(data['sourceStatus'][0])
            with self.subTest(expected=expected):
                self.assert_rejected(data, expected)

    def test_a_failed_source_may_have_no_successful_read(self):
        data = existing()
        data['sourceStatus'][0].update(status='error', lastSuccessfulAt=None)
        self.assertEqual(self.errors(data), [])

    def test_snapshot_metadata_must_be_complete_and_consistent(self):
        cases = [
            (lambda data, version: version.update(dataVersion='0' * 64), '公告內容與 dataVersion 不符'),
            (lambda data, version: version.update(configVersion='0' * 64), '設定與 configVersion 不符'),
            (lambda data, version: version.update(schemaVersion=1), '不支援的資料格式版本'),
            (lambda data, version: version.update(updatedAt='2026-11-16T00:00:00+00:00'), 'updatedAt 不一致'),
            (lambda data, version: [item.update(updatedAt='bad') for item in (data, version)], 'updatedAt 日期無效'),
            (lambda data, version: [item.update(errors=None) for item in (data, version)], 'errors 必須是陣列'),
            (lambda data, version: [item.update(sourceStatus=item['sourceStatus'][:1]) for item in (data, version)], '來源狀態未完整對應'),
        ]
        for mutate, expected in cases:
            data = existing()
            version = make_version(CONFIG, data)
            mutate(data, version)
            with self.subTest(expected=expected):
                errors = validate_snapshot(CONFIG, data, version)
                self.assertEqual(len(errors), 1, errors)
                self.assertIn(expected, errors[0])

    def test_unusable_inputs_and_duplicate_sources_are_rejected(self):
        self.assertEqual(validate_snapshot(CONFIG, [], {}), ['設定、資料與版本必須是 JSON 物件'])
        self.assertEqual(validate_snapshot(CONFIG, {'articles': None}, {}), ['articles 必須是陣列'])
        config = {**CONFIG, 'sources': CONFIG['sources'] + CONFIG['sources'][:1]}
        self.assertIn('來源 ID 缺少或重複', validate_snapshot(config, existing(), make_version(config, existing())))


class SchoolArtifactRuleTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.data = existing()
        self.version = feed.publish(CONFIG, self.data, self.directory)
        self.path = self.directory / 'schools' / 'renai.json'
        self.body = json.loads(self.path.read_text())
        self.article = self.body['articles'][0]

    def errors(self, config=CONFIG):
        return validate_school_artifacts(config, self.data, self.version, self.directory)

    def write(self):
        """Save the edited body with a matching count and hash, so only the edited rule can fail."""
        self.path.write_text(json.dumps(self.body, ensure_ascii=False))
        self.version['schools']['renai'].update(
            articleCount=len(self.body['articles']), dataVersion=content_hash(self.body['articles']))

    def assert_edit_rejected(self, mutate, expected):
        original = copy.deepcopy((self.body, self.version))
        mutate(self.article)
        self.write()
        self.assertIn('仁愛國小: ' + expected, self.errors())
        self.body, self.version = original
        self.article = self.body['articles'][0]

    def test_generated_artifacts_pass_unchanged_and_rewritten(self):
        self.assertEqual(self.errors(), [])
        self.write()
        self.assertEqual(self.errors(), [])

    def test_school_manifest_must_list_every_school_in_the_supported_format(self):
        expected = ['分校版本清單缺少學校或格式版本不符']
        for change in [{'schoolDataSchemaVersion': 2}, {'schools': None}, {'schools': {'renai': self.version['schools']['renai']}}]:
            with self.subTest(change=change):
                self.assertEqual(validate_school_artifacts(CONFIG, self.data, {**self.version, **change}, self.directory), expected)

    def test_unsafe_slug_is_rejected_before_any_file_is_read(self):
        config = copy.deepcopy(CONFIG)
        config['schoolMeta']['仁愛國小']['slug'] = '../renai'
        self.version['schools']['../renai'] = self.version['schools'].pop('renai')
        self.assertEqual(self.errors(config), ['學校 slug 格式無效'])

    def test_entry_path_and_school_must_match(self):
        for change in [{'path': 'data/schools/boai.json'}, {'school': '博愛國小'}]:
            entry = dict(self.version['schools']['renai'])
            self.version['schools']['renai'].update(change)
            with self.subTest(change=change):
                self.assertEqual(self.errors(), ['仁愛國小: 分校資料路徑或學校不符'])
            self.version['schools']['renai'] = entry

    def test_missing_corrupt_or_foreign_files_are_rejected(self):
        for text, expected in [(None, '分校資料無法讀取'), ('{', '分校資料無法讀取'), ('[]', '分校資料格式無效'),
                               (json.dumps({**self.body, 'school': '博愛國小'}), '分校資料格式無效'),
                               (json.dumps({**self.body, 'articles': None}), '分校資料格式無效')]:
            if text is None:
                self.path.unlink()
            else:
                self.path.write_text(text)
            with self.subTest(expected=expected, text=text):
                errors = self.errors()
                self.assertEqual(len(errors), 1, errors)
                self.assertIn(expected, errors[0])

    def test_count_and_hash_must_match_the_file(self):
        for change in [{'articleCount': 99}, {'dataVersion': '0' * 64}]:
            entry = dict(self.version['schools']['renai'])
            self.version['schools']['renai'].update(change)
            with self.subTest(change=change):
                self.assertEqual(self.errors(), ['仁愛國小: 分校筆數或內容雜湊不符'])
            self.version['schools']['renai'] = entry

    def test_each_school_article_rule_rejects_bad_data(self):
        cases = [
            (put('id', None), '公告 ID 無效或重複'),
            (put('title', ' '), '公告標題或摘要格式無效'),
            (put('summary', None), '公告標題或摘要格式無效'),
            (put('published', 'bad'), '分校公告日期無效'),
            (put('url', 'javascript:bad()'), '分校公告網址無效'),
            (put('sourceIds', []), '公告缺少原始來源'),
            (put('origins', None), '公告缺少原始來源'),
            (put('sourceIds', ['boai-news']), '混入其他學校或未知來源'),
            (put('sourceIds', ['renai-news', 'unknown']), '分類與原始來源不一致'),
            (lambda article: article['origins'][0].update(id='unknown'), '原始公告對應錯誤'),
            (lambda article: article['origins'][0].update(url='https://school.test/other'), '原始公告對應錯誤'),
            (lambda article: article['origins'].append(article['origins'][0]), '分校輸出遺失或重複原始公告'),
            (put('attachments', []), '合併後遺失附件 計畫.pdf'),
            (put('attachments', ['其他.pdf']), '合併後遺失附件 計畫.pdf'),
        ]
        for mutate, expected in cases:
            with self.subTest(expected=expected):
                self.assert_edit_rejected(mutate, expected)

    def test_duplicated_and_dropped_articles_are_rejected(self):
        self.assert_edit_rejected(lambda _: self.body['articles'].append(self.article), '公告 ID 無效或重複')
        self.assert_edit_rejected(lambda _: self.body['articles'].clear(), '分校輸出遺失或重複原始公告')

    def test_an_attachment_must_keep_its_link(self):
        link = {'name': '計畫.pdf', 'url': 'https://school.test/plan.pdf'}
        raw = next(item for item in self.data['articles'] if item['sourceId'] == 'renai-news')
        raw['attachments'] = [link]
        self.version = feed.publish(CONFIG, self.data, self.directory)
        self.body = json.loads(self.path.read_text())
        self.article = self.body['articles'][0]
        self.assertEqual(self.errors(), [])
        self.assert_edit_rejected(put('attachments', ['計畫.pdf']), '合併後遺失附件 計畫.pdf')


if __name__ == '__main__':
    unittest.main()
