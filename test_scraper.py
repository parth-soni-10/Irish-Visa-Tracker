import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import Mock, patch

import pandas as pd
import requests
import scraper


IST = timezone(timedelta(hours=5, minutes=30))


def ist(dt_str, hour=11):
    """Fixed IST datetime for tests, e.g. ist("2026-08-14")."""
    return datetime.fromisoformat(dt_str).replace(tzinfo=IST).replace(hour=hour)


class LocalHistoryTests(unittest.TestCase):
    """load_history / save_history against a tmp DATA_DIR."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir_patch = patch("scraper.DATA_DIR", Path(self.tmp.name))
        self.dir_patch.start()
        self.addCleanup(self.dir_patch.stop)

    def test_missing_file_returns_empty_list(self):
        self.assertEqual(scraper.load_history(), [])

    def test_roundtrip_preserves_rows(self):
        rows = [["2026-08-11", "IRL100", "Granted"],
                ["2026-08-12", "NO_FILE_2026-08-12", scraper.NO_UPLOAD_MESSAGE]]
        scraper.save_history(rows)
        self.assertEqual(scraper.load_history(), rows)

    def test_corrupt_json_raises_history_error(self):
        scraper._history_path().parent.mkdir(parents=True, exist_ok=True)
        scraper._history_path().write_text("{not json", encoding="utf-8")
        with self.assertRaises(scraper.HistoryError):
            scraper.load_history()

    def test_invalid_row_shape_raises_history_error(self):
        path = scraper._history_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text('[["2026-08-11", "IRL100"]]', encoding="utf-8")
        with self.assertRaises(scraper.HistoryError):
            scraper.load_history()


class PlaceholderOpsTests(unittest.TestCase):
    """push/upsert/clear operate on plain lists, no I/O."""

    def test_push_appends_arrays(self):
        rows = [["2026-08-10", "IRL100", "Granted"]]
        scraper.push_new_rows(
            rows, [{"date": "2026-08-12", "irl": "IRL101", "decision": "Refused"}])
        self.assertEqual(rows[-1], ["2026-08-12", "IRL101", "Refused"])

    def test_placeholder_upsert_never_duplicates(self):
        rows = []
        scraper.set_no_file_placeholder(rows, "2026-08-12", scraper.NO_UPLOAD_MESSAGE)
        scraper.set_no_file_placeholder(rows, "2026-08-12", scraper.WEEKEND_MESSAGE)
        self.assertEqual(
            rows, [["2026-08-12", "NO_FILE_2026-08-12", scraper.WEEKEND_MESSAGE]])

    def test_clear_removes_only_that_dates_placeholder(self):
        rows = [["2026-08-12", "NO_FILE_2026-08-12", scraper.NO_UPLOAD_MESSAGE],
                ["2026-08-12", "IRL100", "Granted"]]
        scraper.clear_no_file_placeholder(rows, "2026-08-12")
        self.assertEqual(rows, [["2026-08-12", "IRL100", "Granted"]])
        scraper.clear_no_file_placeholder(rows, "2026-08-12")  # no-op, must not raise


class ReconcileRowsTests(unittest.TestCase):
    """The cumulative official file is authoritative, not append-only."""

    def test_updates_corrected_decision_and_adds_new_rows(self):
        rows = [
            ["2026-07-12", "100", "Refused"],
            ["2026-07-12", "101", "Refused"],
            ["2026-07-12", "NO_FILE_2026-07-12", scraper.NO_UPLOAD_MESSAGE],
        ]
        source = {"100": "Approved", "101": "Refused", "102": "Approved"}
        new_rows, corrected, removed, prune_skipped = scraper.reconcile_rows(
            rows, source, "2026-11-11")

        self.assertEqual(rows[0], ["2026-07-12", "100", "Approved"])
        self.assertEqual(rows[1], ["2026-07-12", "101", "Refused"])
        self.assertEqual(rows[2][1], "NO_FILE_2026-07-12")
        self.assertEqual(rows[3], ["2026-11-11", "102", "Approved"])
        self.assertEqual(new_rows, [{"date": "2026-11-11", "irl": "102", "decision": "Approved"}])
        self.assertEqual(corrected, 1)
        self.assertEqual(removed, 0)
        self.assertFalse(prune_skipped)

    def test_removes_numbers_absent_from_current_source(self):
        rows = [["2026-07-12", str(number), "Approved"] for number in range(10)]
        source = {str(number): "Approved" for number in range(9)}

        new_rows, corrected, removed, prune_skipped = scraper.reconcile_rows(
            rows, source, "2026-11-11")

        self.assertEqual(removed, 1)
        self.assertFalse(prune_skipped)
        self.assertNotIn("9", {row[1] for row in rows})
        self.assertEqual(len(rows), 9)
        self.assertEqual(new_rows, [])
        self.assertEqual(corrected, 0)

    def test_skips_removals_when_source_looks_partial(self):
        rows = [["2026-07-12", str(number), "Approved"] for number in range(10)]
        source = {"0": "Approved"}

        new_rows, corrected, removed, prune_skipped = scraper.reconcile_rows(
            rows, source, "2026-11-11")

        self.assertEqual(removed, 0)
        self.assertTrue(prune_skipped)
        self.assertEqual(len(rows), 10)
        self.assertEqual(new_rows, [])
        self.assertEqual(corrected, 0)

    def test_preserves_other_years_and_legacy_placeholders(self):
        rows = [
            ["2025-12-31", "100", "Refused"],
            ["2026-07-12", "100", "Refused"],
            ["2026-07-15", "NO_FILE_UPLOADED_2026-07-15",
             "Visa office didn't upload any file."],
        ]
        new_rows, corrected, removed, prune_skipped = scraper.reconcile_rows(
            rows, {"100": "Approved"}, "2026-11-11")

        self.assertEqual(rows[0], ["2025-12-31", "100", "Refused"])
        self.assertEqual(rows[1], ["2026-07-12", "100", "Approved"])
        self.assertEqual(rows[2][1], "NO_FILE_UPLOADED_2026-07-15")
        self.assertEqual(corrected, 1)
        self.assertEqual(removed, 0)
        self.assertFalse(prune_skipped)
        self.assertEqual(new_rows, [])


class UpdateMetaTests(unittest.TestCase):
    def test_update_meta_writes_json_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            with patch("scraper.DATA_DIR", Path(tmp)):
                scraper.update_meta({"lastRunAt": "2026-08-12T11:00:00", "ok": True})
                saved = json.loads(
                    (Path(tmp) / "visa_meta.json").read_text(encoding="utf-8"))
        self.assertTrue(saved["ok"])


class CorruptHistoryTests(unittest.TestCase):
    """A corrupt local baseline must fail loudly - never scrape or write."""

    def _run_with_history(self, content):
        with tempfile.TemporaryDirectory() as tmp:
            if content is not None:
                Path(tmp, "visa_decisions.json").write_text(content, encoding="utf-8")
            with patch("scraper.DATA_DIR", Path(tmp)), \
                 patch("scraper.find_decisions_link") as find_decisions_link:
                with self.assertRaises(SystemExit) as exited:
                    scraper.main()
                self.assertEqual(exited.exception.code, 1)
                find_decisions_link.assert_not_called()

    def test_main_exits_1_on_corrupt_history(self):
        self._run_with_history("{not json")

    def test_main_exits_1_on_invalid_row_shape(self):
        self._run_with_history('[["2026-08-11", "IRL100"]]')

    def test_main_starts_clean_on_missing_history(self):
        # Missing file is fine (first run): the weekend path writes its
        # placeholder and meta to the fresh DATA_DIR.
        with tempfile.TemporaryDirectory() as tmp:
            with patch("scraper.DATA_DIR", Path(tmp)), \
                 patch("scraper.now_ist", return_value=ist("2026-08-15")), \
                 patch("scraper.check_holiday", return_value=None):
                try:
                    scraper.main()
                    exited = None
                except SystemExit as e:
                    exited = e.code
            self.assertIsNone(exited)
            saved = json.loads(
                (Path(tmp) / "visa_decisions.json").read_text(encoding="utf-8"))
            self.assertIn(
                ["2026-08-15", "NO_FILE_2026-08-15", scraper.WEEKEND_MESSAGE], saved)


class MainPlaceholderTests(unittest.TestCase):
    """The placeholder / gap-filling decision logic inside main()."""

    @staticmethod
    def run_main(now, existing_rows, filename="20260811_NDVO_Visa_Decisions.ods",
                 new_irls=(), fail_scrape=False, blocked_scrape=False,
                 blocked_page=False, holiday=None,
                 closure_dates=None, saved_closures=None):
        """Run main() with everything mocked except the decision logic.
        Returns (push, set_ph, clear_ph, exit_code, meta, save)."""
        # The real ODS is cumulative, so include the rows already on record in
        # the mocked source file as well as the newly published ones.
        source_irls = [
            row[1] for row in existing_rows
            if not scraper._is_placeholder_row(row)
        ]
        source_irls.extend("IRL" + irl for irl in new_irls)
        source_irls = list(dict.fromkeys(source_irls))
        df = scraper.pd.DataFrame(
            [[irl, "Approved"] for irl in source_irls],
            columns=["IRL Number", "Decision"],
        )
        with patch("scraper.now_ist", return_value=now), \
             patch("scraper.MIN_SOURCE_ROWS", 1), \
             patch("scraper.MAX_LATE_BUSINESS_DAYS", 30), \
             patch("scraper._stored_file_date", return_value=None), \
             patch("scraper.load_history", return_value=existing_rows), \
             patch("scraper.check_holiday", return_value=holiday), \
             patch("scraper._closure_dates", return_value=set(closure_dates or ())), \
             patch("scraper.saved_closure_dates",
                   return_value=set(saved_closures or ())), \
             patch("scraper.find_decisions_link",
                   side_effect=(scraper.SourceBlockedError("Source unreachable - timeout")
                                if blocked_page
                                else RuntimeError("site down") if fail_scrape
                                else None),
                   return_value=(None if (blocked_page or fail_scrape)
                                 else "https://example.org/decisions.ods")), \
             patch("scraper.download_and_parse_decisions",
                   side_effect=scraper.SourceBlockedError("HTTP 404") if blocked_scrape else None,
                   return_value=None if blocked_scrape else (filename, df)), \
             patch("scraper.detect_columns", return_value=("IRL Number", "Decision")), \
             patch("scraper.push_new_rows") as push, \
             patch("scraper.set_no_file_placeholder") as set_ph, \
             patch("scraper.clear_no_file_placeholder") as clear_ph, \
             patch("scraper.update_meta") as upd_meta, \
             patch("scraper.save_history") as save:
            try:
                scraper.main()
                exited = None
            except SystemExit as e:
                exited = e.code
        return push, set_ph, clear_ph, exited, upd_meta, save

    def test_stale_file_backfills_all_gap_days_and_today(self):
        # The exact Aug 2026 incident: last file dated 2026-08-11, runs keep
        # succeeding on the 12th-14th while the site still hosts that same
        # file. Every gap day (12, 13, 14) must get a no-upload placeholder.
        now = ist("2026-08-14")
        existing = [
            ["2026-08-11", "IRL100", "Granted"],
            ["2026-08-11", "IRL101", "Refused"],
            ["2026-08-08", "NO_FILE_2026-08-08", scraper.WEEKEND_MESSAGE],
        ]
        push, set_ph, clear_ph, exited, upd_meta, save = self.run_main(
            now, existing, new_irls=("100",), closure_dates={(8, 13), (8, 14)})
        self.assertIsNone(exited)
        push.assert_not_called()
        self.assertEqual([c.args[1] for c in set_ph.call_args_list],
                         ["2026-08-12", "2026-08-13", "2026-08-14"])
        for c in set_ph.call_args_list:
            self.assertEqual(c.args[2], scraper.NO_UPLOAD_MESSAGE)
        clear_ph.assert_not_called()

    def test_new_rows_stamped_with_today_not_filename_date(self):
        # Normal lag day: the file dated Aug 11 appears on Aug 12 (published
        # the following morning). New rows are stamped with TODAY (Aug 12), not
        # the filename date (Aug 11), so the daily summary shows the count
        # against the day it was scraped. Today has real data, so no "no file"
        # placeholder is written for it - any stale one is cleared instead.
        now = ist("2026-08-12")
        existing = [["2026-08-10", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = self.run_main(now, existing, new_irls=("101",))
        self.assertIsNone(exited)
        push.assert_called_once()
        self.assertEqual(push.call_args.args[1],
                         [{"date": "2026-08-12", "irl": "IRL101", "decision": "Approved"}])
        set_ph.assert_not_called()
        clear_ph.assert_called_once()
        self.assertEqual(clear_ph.call_args.args[1], "2026-08-12")

    def test_stale_file_with_no_new_rows_places_today_placeholder(self):
        # A stale file whose decisions are all already recorded means no new
        # data today: today keeps its "no file yet" placeholder, and empty gap
        # days after the file's date are backfilled too.
        now = ist("2026-08-12")
        existing = [["2026-08-11", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = self.run_main(now, existing, new_irls=("100",))
        self.assertIsNone(exited)
        push.assert_not_called()
        self.assertEqual([c.args[1] for c in set_ph.call_args_list], ["2026-08-12"])
        clear_ph.assert_not_called()

    def test_file_dated_today_clears_placeholder_and_skips_placeholder(self):
        now = ist("2026-08-12")
        existing = [["2026-08-11", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = self.run_main(
            now, existing, filename="20260812_NDVO_Visa_Decisions.ods", new_irls=("200",))
        self.assertIsNone(exited)
        push.assert_called_once()
        self.assertEqual(push.call_args.args[1][0]["date"], "2026-08-12")
        clear_ph.assert_called_once()
        self.assertEqual(clear_ph.call_args.args[1], "2026-08-12")
        set_ph.assert_not_called()

    def test_scrape_failure_places_today_only_and_fails(self):
        now = ist("2026-08-14")
        existing = [["2026-08-11", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = self.run_main(
            now, existing, fail_scrape=True, closure_dates={(8, 13), (8, 14)})
        self.assertEqual(exited, 1)
        self.assertEqual([c.args[1] for c in set_ph.call_args_list], ["2026-08-14"])
        self.assertEqual(set_ph.call_args.args[2], scraper.NO_UPLOAD_MESSAGE)
        push.assert_not_called()

    def test_blocked_decision_file_is_a_recorded_gap_not_a_failure(self):
        now = ist("2026-08-12")
        existing = [["2026-08-11", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = self.run_main(
            now, existing, blocked_scrape=True)
        self.assertIsNone(exited)
        push.assert_not_called()
        set_ph.assert_called_once()
        self.assertEqual(set_ph.call_args.args[1], "2026-08-12")
        self.assertEqual(set_ph.call_args.args[2], scraper.NO_UPLOAD_MESSAGE)
        upd_meta.assert_called_once()

    def test_blocked_source_does_not_trip_fatal_gap_alert(self):
        # Five stale business days would normally make the gap alert exit 1.
        # An explicit upstream block must still record the run and let the
        # pipeline build the previous snapshot instead of aborting again.
        now = ist("2026-08-18")
        existing = [["2026-08-11", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = self.run_main(
            now, existing, blocked_scrape=True)
        self.assertIsNone(exited)
        upd_meta.assert_called_once()
        push.assert_not_called()

    def test_unreachable_page_is_a_blocked_source(self):
        # A DNS or connection failure is upstream availability, not a parser
        # change: it must record a gap and let the pipeline publish, exactly
        # like a 403 does.
        with patch("scraper.requests.get",
                   side_effect=scraper.requests.exceptions.ConnectionError("dns")):
            with self.assertRaises(scraper.SourceBlockedError):
                scraper.find_decisions_link()

    def test_timed_out_decision_file_is_a_blocked_source(self):
        with patch("scraper.requests.get",
                   side_effect=scraper.requests.exceptions.Timeout("60s")):
            with self.assertRaises(scraper.SourceBlockedError):
                scraper.download_and_parse_decisions("https://example.org/d.ods")

    def test_unreachable_source_does_not_exit_non_zero(self):
        now = ist("2026-08-18")
        existing = [["2026-08-11", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = self.run_main(
            now, existing, blocked_page=True)
        self.assertIsNone(exited)
        push.assert_not_called()
        upd_meta.assert_called_once()

    def test_blocked_page_status_raises_source_blocked(self):
        response = Mock(status_code=403, content=b"", text="", headers={})
        with patch("scraper.requests.get", return_value=response):
            with self.assertRaises(scraper.SourceBlockedError):
                scraper.find_decisions_link()

    def test_blocked_http_status_raises_source_blocked(self):
        response = Mock(status_code=404, content=b"", headers={})
        with patch("scraper.requests.get", return_value=response):
            with self.assertRaises(scraper.SourceBlockedError):
                scraper.download_and_parse_decisions("https://example.org/missing.ods")

    def test_weekend_creates_closed_placeholder_and_heals_weekday_gaps(self):
        # Saturday Aug 15: weekend placeholder for today, plus backfill of the
        # weekday gaps (12, 13, 14) since the last real data (Aug 11).
        now = ist("2026-08-15")
        existing = [["2026-08-11", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = self.run_main(now, existing)
        self.assertIsNone(exited)
        calls = {c.args[1]: c.args[2] for c in set_ph.call_args_list}
        self.assertEqual(calls["2026-08-15"], scraper.WEEKEND_MESSAGE)
        self.assertEqual(calls["2026-08-12"], scraper.NO_UPLOAD_MESSAGE)
        self.assertEqual(calls["2026-08-13"], scraper.NO_UPLOAD_MESSAGE)
        self.assertEqual(calls["2026-08-14"], scraper.NO_UPLOAD_MESSAGE)
        self.assertEqual(len(calls), 4)
        push.assert_not_called()

    def test_holiday_creates_closed_placeholder_and_heals_gaps(self):
        now = ist("2026-08-13")
        existing = [["2026-08-11", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = self.run_main(
            now, existing, holiday="Embassy Closed for Relocation")
        self.assertIsNone(exited)
        calls = {c.args[1]: c.args[2] for c in set_ph.call_args_list}
        self.assertEqual(calls["2026-08-13"],
                         "Embassy is closed today for Embassy Closed for Relocation")
        self.assertEqual(calls["2026-08-12"], scraper.NO_UPLOAD_MESSAGE)
        self.assertEqual(len(calls), 2)
        push.assert_not_called()

    def test_backfill_uses_weekend_message_for_weekend_gaps(self):
        # Monday Aug 17, still nothing newer than Aug 11 (office relocation
        # gap). Weekend gap days must get the closed-office message, weekdays
        # the no-upload message.
        now = ist("2026-08-17")
        existing = [["2026-08-11", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = self.run_main(
            now, existing, closure_dates={(8, 13), (8, 14)})
        self.assertIsNone(exited)
        calls = {c.args[1]: c.args[2] for c in set_ph.call_args_list}
        self.assertEqual(calls["2026-08-15"], scraper.WEEKEND_MESSAGE)
        self.assertEqual(calls["2026-08-16"], scraper.WEEKEND_MESSAGE)
        self.assertEqual(calls["2026-08-12"], scraper.NO_UPLOAD_MESSAGE)
        self.assertEqual(calls["2026-08-13"], scraper.NO_UPLOAD_MESSAGE)
        self.assertEqual(calls["2026-08-14"], scraper.NO_UPLOAD_MESSAGE)
        self.assertEqual(calls["2026-08-17"], scraper.NO_UPLOAD_MESSAGE)
        self.assertEqual(len(calls), 6)
        push.assert_not_called()

    def test_today_real_data_is_still_reconciled(self):
        # A correction can arrive after the first run of the day. Do not skip
        # the scrape just because today's rows already exist: apply the new
        # decision in place, without appending a duplicate or a placeholder.
        now = ist("2026-08-12")
        existing = [["2026-08-12", "IRL100", "Refused"]]
        push, set_ph, clear_ph, exited, upd_meta, save = self.run_main(
            now, existing, new_irls=("100",))
        self.assertIsNone(exited)
        self.assertEqual(existing[0], ["2026-08-12", "IRL100", "Approved"])
        push.assert_not_called()
        set_ph.assert_not_called()
        clear_ph.assert_not_called()
        upd_meta.assert_called_once()

    def test_backfill_skips_dates_that_already_have_rows(self):
        # Second run of the day: Aug 12 placeholder already exists -> only
        # genuinely missing days (13, 14) get upserted. No duplicates ever.
        now = ist("2026-08-14")
        existing = [
            ["2026-08-11", "IRL100", "Granted"],
            ["2026-08-12", "NO_FILE_2026-08-12", scraper.NO_UPLOAD_MESSAGE],
        ]
        push, set_ph, clear_ph, exited, upd_meta, save = self.run_main(
            now, existing, closure_dates={(8, 13), (8, 14)})
        self.assertIsNone(exited)
        self.assertEqual([c.args[1] for c in set_ph.call_args_list],
                         ["2026-08-13", "2026-08-14"])
        push.assert_not_called()

    def test_placeholder_rows_do_not_count_as_real_data(self):
        self.assertTrue(scraper._is_placeholder_row(
            ["2026-08-12", "NO_FILE_2026-08-12", scraper.NO_UPLOAD_MESSAGE]))
        self.assertTrue(scraper._is_placeholder_row(
            ["2026-08-08", "NO_FILE_2026-08-08", scraper.WEEKEND_MESSAGE]))
        self.assertTrue(scraper._is_placeholder_row(
            ["2026-08-13", "NO_FILE_2026-08-13", "Embassy is closed today for X"]))
        self.assertTrue(scraper._is_placeholder_row(
            ["2026-07-15", "NO_FILE_UPLOADED_2026-07-15",
             "Visa office didn't upload any file."]))
        self.assertFalse(scraper._is_placeholder_row(["2026-08-11", "IRL100", "Granted"]))


class HolidayParsingTests(unittest.TestCase):
    """check_holiday / extract_candidate_lines against controlled HTML."""

    TABLE = """
    <div id="closure-dates-2026">
      <table>
        <tr><td>New Year's Day</td><td>01 January</td><td>Thursday</td></tr>
        <tr><td>Embassy Closed for Relocation</td><td>13 & 14 August</td><td>Thursday and Friday</td></tr>
        <tr><td>August Bank Holiday</td><td>03 August</td><td>Monday</td></tr>
      </table>
      <ul><li>Footer link one</li><li>Footer link two</li></ul>
    </div>
    """

    @staticmethod
    def mock_page(get, html):
        resp = Mock()
        resp.status_code = 200
        resp.text = html
        get.return_value = resp

    def test_candidate_lines_prefer_table_over_footer_lists(self):
        section = scraper.extract_closure_section(self.TABLE, 2026)
        lines = scraper.extract_candidate_lines(section)
        joined = "\n".join(lines)
        self.assertIn("Embassy Closed for Relocation", joined)
        self.assertIn("New Year's Day", joined)
        self.assertNotIn("Footer link", joined)

    def test_range_date_matches_both_days(self):
        with patch("scraper.requests.get") as get:
            self.mock_page(get, self.TABLE)
            self.assertEqual(scraper.check_holiday(ist("2026-08-13")),
                             "Embassy Closed for Relocation")
            self.assertEqual(scraper.check_holiday(ist("2026-08-14")),
                             "Embassy Closed for Relocation")
            self.assertIsNone(scraper.check_holiday(ist("2026-08-15")))

    def test_single_date_holiday_matches(self):
        with patch("scraper.requests.get") as get:
            self.mock_page(get, self.TABLE)
            self.assertEqual(scraper.check_holiday(ist("2026-01-01")), "New Year's Day")
            self.assertEqual(scraper.check_holiday(ist("2026-08-03")), "August Bank Holiday")
            self.assertIsNone(scraper.check_holiday(ist("2026-08-04")))

    def test_whole_page_fallback_still_works_when_anchor_missing(self):
        # No closure-dates-2026 anchor: the whole page is scanned, and the
        # closure table inside it must still be found (not shadowed by <li>).
        with patch("scraper.requests.get") as get:
            self.mock_page(get, self.TABLE)
            section = scraper.extract_closure_section(self.TABLE, 2027)
            self.assertEqual(section, self.TABLE)  # fallback: whole page
            lines = scraper.extract_candidate_lines(section)
            joined = "\n".join(lines)
            self.assertIn("Embassy Closed for Relocation", joined)
            self.assertNotIn("Footer link", joined)


class FilenameDateTests(unittest.TestCase):
    """parse_date_from_filename: valid stamps parse, anything else falls back
    to today so a malformed name can never push garbage dates into the Sheet."""

    @patch("scraper.now_ist", return_value=ist("2026-08-14"))
    def test_parses_valid_stamp(self, _now):
        self.assertEqual(scraper.parse_date_from_filename("20260811_NDVO_Visa_Decisions.ods"),
                         "2026-08-11")
        self.assertEqual(scraper.parse_date_from_filename("visa_20260115.ods"), "2026-01-15")

    @patch("scraper.now_ist", return_value=ist("2026-08-14"))
    def test_falls_back_to_today_for_malformed_names(self, _now):
        cases = [
            "abc-12345678-def.ods",  # UUID-shaped 8 digits, not a real date
            "visa.ods",              # no digits at all
            "x1234567.ods",          # only 7 digits
            "y_20260000.ods",        # month 00
            "y_20261301.ods",        # month 13
            "y_20260230.ods",        # Feb 30
        ]
        for name in cases:
            with self.subTest(name=name):
                self.assertEqual(scraper.parse_date_from_filename(name), "2026-08-14")


class BackfillHelperTests(unittest.TestCase):
    """Direct unit tests for _latest_real_date and _backfill_missing_days."""

    def test_latest_real_date_ignores_placeholders_and_garbage(self):
        rows = [
            ["2026-08-11", "IRL001", "Granted"],
            ["2026-08-12", "NO_FILE_2026-08-12", scraper.NO_UPLOAD_MESSAGE],
            ["not-a-date", "IRL002", "Granted"],
            ["2026-08-10", "IRL003", "Refused"],
        ]
        self.assertEqual(scraper._latest_real_date(rows), "2026-08-11")

    def test_latest_real_date_none_when_only_placeholders(self):
        self.assertIsNone(scraper._latest_real_date(
            [["2026-08-12", "NO_FILE_2026-08-12", scraper.NO_UPLOAD_MESSAGE]]))
        self.assertIsNone(scraper._latest_real_date([]))

    @patch("scraper.set_no_file_placeholder")
    def test_backfill_uses_anchor_and_skips_existing_and_skip_date(self, set_ph):
        existing = [
            ["2026-08-11", "IRL001", "Granted"],
            ["2026-08-13", "NO_FILE_2026-08-13", scraper.NO_UPLOAD_MESSAGE],
        ]
        scraper._backfill_missing_days(existing, ist("2026-08-15"),
                                       anchor="2026-08-11", skip_date="2026-08-15")
        calls = {c.args[1]: c.args[2] for c in set_ph.call_args_list}
        # 12 missing -> no-upload; 13 already exists -> untouched;
        # 14 missing -> no-upload; 15 skipped by skip_date
        self.assertEqual(calls, {
            "2026-08-12": scraper.NO_UPLOAD_MESSAGE,
            "2026-08-14": scraper.NO_UPLOAD_MESSAGE,
        })

    @patch("scraper.set_no_file_placeholder")
    def test_backfill_weekend_days_get_closed_message(self, set_ph):
        scraper._backfill_missing_days([], ist("2026-08-17"), anchor="2026-08-14")
        calls = {c.args[1]: c.args[2] for c in set_ph.call_args_list}
        self.assertEqual(calls["2026-08-15"], scraper.WEEKEND_MESSAGE)
        self.assertEqual(calls["2026-08-16"], scraper.WEEKEND_MESSAGE)
        self.assertEqual(calls["2026-08-17"], scraper.NO_UPLOAD_MESSAGE)

    @patch("scraper.set_no_file_placeholder")
    def test_backfill_uses_latest_real_date_when_no_anchor(self, set_ph):
        existing = [["2026-08-10", "IRL001", "Granted"]]
        scraper._backfill_missing_days(existing, ist("2026-08-12"))
        self.assertEqual([c.args[1] for c in set_ph.call_args_list],
                         ["2026-08-11", "2026-08-12"])

    @patch("scraper.set_no_file_placeholder")
    def test_backfill_is_noop_on_bad_anchor_or_no_data(self, set_ph):
        scraper._backfill_missing_days([], ist("2026-08-12"), anchor="garbage")
        scraper._backfill_missing_days([], ist("2026-08-12"))
        set_ph.assert_not_called()


class DateLineParsingTests(unittest.TestCase):
    """_dates_in_line / _holiday_name: single dates, ordinals, abbreviations
    and ranges like '13 & 14 August'."""

    def test_dates_in_line_handles_formats(self):
        self.assertEqual(set(scraper._dates_in_line("Embassy Closed for Relocation 13 & 14 August Thursday and Friday")),
                         {(13, 8), (14, 8)})
        self.assertEqual(set(scraper._dates_in_line("Closed 13 and 14 August")), {(13, 8), (14, 8)})
        self.assertEqual(set(scraper._dates_in_line("Closed 13th August")), {(13, 8)})
        self.assertEqual(set(scraper._dates_in_line("Holi 04 March Wednesday")), {(4, 3)})
        self.assertEqual(set(scraper._dates_in_line("03 Aug")), {(3, 8)})
        self.assertEqual(set(scraper._dates_in_line("No dates here at all")), set())

    def test_holiday_name_strips_date_tokens(self):
        self.assertEqual(
            scraper._holiday_name("Embassy Closed for Relocation 13 & 14 August Thursday and Friday"),
            "Embassy Closed for Relocation")
        self.assertEqual(scraper._holiday_name("New Year's Day 01 January Thursday"), "New Year's Day")
        self.assertEqual(scraper._holiday_name("13 & 14 August"), "Public Holiday")


class GapAlertHelperTests(unittest.TestCase):
    """Direct unit tests for _count_stale_business_days and _latest_file_date."""

    def test_counts_business_days_excluding_weekends_and_closures(self):
        # Fri 14 -> Mon 17: only Monday is a business day (Sat/Sun excluded).
        self.assertEqual(
            scraper._count_stale_business_days("2026-08-14", ist("2026-08-17"), set()),
            1,
        )
        # Tue 11 -> Fri 14 with 13 & 14 closed: only Wed 12 counts.
        self.assertEqual(
            scraper._count_stale_business_days("2026-08-11", ist("2026-08-14"),
                                               {(8, 13), (8, 14)}),
            1,
        )
        # Mon 10 -> Thu 13, no closures: Tue/Wed/Thu = 3.
        self.assertEqual(
            scraper._count_stale_business_days("2026-08-10", ist("2026-08-13"), set()),
            3,
        )
        # Same-day file date: zero stale days.
        self.assertEqual(
            scraper._count_stale_business_days("2026-08-13", ist("2026-08-13"), set()),
            0,
        )

    def test_count_returns_zero_for_garbage_dates(self):
        self.assertEqual(scraper._count_stale_business_days("garbage", ist("2026-08-13"), set()), 0)
        self.assertEqual(scraper._count_stale_business_days(None, ist("2026-08-13"), set()), 0)

    def test_latest_file_date_prefers_newer_of_fetch_and_existing(self):
        rows = [["2026-08-11", "IRL001", "Granted"]]
        self.assertEqual(scraper._latest_file_date(rows, "2026-08-12"), "2026-08-12")
        self.assertEqual(scraper._latest_file_date(rows, "2026-08-10"), "2026-08-11")
        self.assertEqual(scraper._latest_file_date(rows, None), "2026-08-11")
        self.assertIsNone(scraper._latest_file_date([], None))


class GapAlertTests(unittest.TestCase):
    """The 3+-business-day no-new-file guard inside main()."""

    def test_guard_fires_after_3_business_days_without_new_file(self):
        # Latest file dated Mon Aug 10; by Thu Aug 13 (Tue/Wed/Thu all business
        # days, no closures) no new file has appeared -> the run must fail.
        now = ist("2026-08-13")
        existing = [["2026-08-10", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = MainPlaceholderTests.run_main(
            now, existing, filename="20260810_NDVO_Visa_Decisions.ods")
        self.assertEqual(exited, 1)
        # Placeholders are still written before the guard fails the run.
        self.assertEqual([c.args[1] for c in set_ph.call_args_list],
                         ["2026-08-11", "2026-08-12", "2026-08-13"])
        push.assert_not_called()

    def test_guard_does_not_fire_after_only_2_business_days(self):
        now = ist("2026-08-12")
        existing = [["2026-08-10", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = MainPlaceholderTests.run_main(
            now, existing, filename="20260810_NDVO_Visa_Decisions.ods")
        self.assertIsNone(exited)

    def test_guard_excludes_listed_closure_days(self):
        # Relocation closure on Thu 13 + Fri 14 means only Wed 12 counts, so
        # the guard stays silent on Fri 14.
        now = ist("2026-08-14")
        existing = [["2026-08-11", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = MainPlaceholderTests.run_main(
            now, existing, closure_dates={(8, 13), (8, 14)})
        self.assertIsNone(exited)

class RunMetaTests(unittest.TestCase):
    """_run_meta(): the run-status object the dashboard reads via ?action=meta."""

    def test_run_meta_shape_and_closure_formatting(self):
        now = ist("2026-08-14")
        meta = scraper._run_meta(now, {"A", "B"}, new_rows=[{"irl": "C"}],
                                 fetch_date="2026-08-13", file_rows=3,
                                 closure_dates={(8, 13), (8, 14)})
        self.assertEqual(meta["lastRunAt"], now.strftime("%Y-%m-%dT%H:%M:%S") + "+05:30")
        self.assertEqual(meta["sheetRows"], 2)
        self.assertEqual(meta["newRows"], 1)
        self.assertEqual(meta["fileDate"], "2026-08-13")
        self.assertEqual(meta["fileRows"], 3)
        self.assertTrue(meta["ok"])
        self.assertEqual(meta["closureDates"], ["2026-08-13", "2026-08-14"])

    def test_run_meta_defaults_when_scrape_failed(self):
        now = ist("2026-08-14")
        meta = scraper._run_meta(now, set(), ok=False, closure_dates=set())
        self.assertFalse(meta["ok"])
        self.assertEqual(meta["newRows"], 0)
        self.assertIsNone(meta["fileDate"])
        self.assertIsNone(meta["fileRows"])
        self.assertEqual(meta["closureDates"], [])

    def test_main_records_meta_with_closure_dates_on_success(self):
        now = ist("2026-08-12")
        existing = [["2026-08-10", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = MainPlaceholderTests.run_main(
            now, existing, new_irls=("101",), closure_dates={(8, 13), (8, 14)})
        self.assertIsNone(exited)
        upd_meta.assert_called_once()
        meta = upd_meta.call_args.args[0]
        self.assertTrue(meta["ok"])
        self.assertEqual(meta["newRows"], 1)
        # existing_irl grows as new rows are deduped, so sheetRows is the
        # post-push total (1 existing + 1 new).
        self.assertEqual(meta["sheetRows"], 2)
        self.assertEqual(meta["fileDate"], "2026-08-11")
        self.assertEqual(meta["closureDates"], ["2026-08-13", "2026-08-14"])

    def test_saved_closure_dates_reads_only_the_requested_year(self):
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, "visa_meta.json").write_text(json.dumps({
                "closureDates": ["2026-01-01", "2026-12-25", "2025-12-25", "nonsense", 7],
            }), encoding="utf-8")
            with patch("scraper.DATA_DIR", Path(tmp)):
                self.assertEqual(scraper.saved_closure_dates(2026), {(1, 1), (12, 25)})
                self.assertEqual(scraper.saved_closure_dates(2027), set())

    def test_weekend_run_keeps_recorded_closure_dates(self):
        # 2026-11-21 was a Saturday: the weekend path used to overwrite the
        # stored holiday list with an empty one because it never fetched it.
        now = ist("2026-08-15")
        existing = [["2026-08-11", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = MainPlaceholderTests.run_main(
            now, existing, saved_closures={(12, 25)})
        self.assertIsNone(exited)
        self.assertEqual(upd_meta.call_args.args[0]["closureDates"], ["2026-12-25"])

    def test_holiday_run_keeps_recorded_closure_dates(self):
        now = ist("2026-08-13")
        existing = [["2026-08-11", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = MainPlaceholderTests.run_main(
            now, existing, holiday="Embassy Closed", saved_closures={(8, 13)})
        self.assertIsNone(exited)
        self.assertEqual(upd_meta.call_args.args[0]["closureDates"], ["2026-08-13"])

    def test_failed_closure_fetch_falls_back_to_recorded_dates(self):
        now = ist("2026-08-12")
        existing = [["2026-08-10", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = MainPlaceholderTests.run_main(
            now, existing, new_irls=("101",), closure_dates=set(),
            saved_closures={(1, 1)})
        self.assertIsNone(exited)
        self.assertEqual(upd_meta.call_args.args[0]["closureDates"], ["2026-01-01"])

    def test_main_records_failed_meta_when_scrape_fails(self):
        now = ist("2026-08-12")
        existing = [["2026-08-10", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = MainPlaceholderTests.run_main(
            now, existing, fail_scrape=True)
        self.assertEqual(exited, 1)
        upd_meta.assert_called_once()
        self.assertFalse(upd_meta.call_args.args[0]["ok"])
        self.assertIsNone(upd_meta.call_args.args[0]["fileRows"])

    def test_main_records_meta_when_today_has_real_data(self):
        # A run that already has today's data still records its status after
        # the reconciliation attempt, so the health card shows the pipeline is
        # alive.
        now = ist("2026-08-12")
        existing = [["2026-08-12", "IRL100", "Granted"]]
        push, set_ph, clear_ph, exited, upd_meta, save = MainPlaceholderTests.run_main(
            now, existing)
        self.assertIsNone(exited)
        upd_meta.assert_called_once()
        self.assertTrue(upd_meta.call_args.args[0]["ok"])
        self.assertEqual(upd_meta.call_args.args[0]["newRows"], 0)
class SourceShapeGuardTests(unittest.TestCase):
    """A 200 response is not an ingest until the source shape is safe."""

    TODAY = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)

    def test_rejects_too_few_rows(self):
        with patch("scraper.MIN_SOURCE_ROWS", 1000):
            with self.assertRaisesRegex(ValueError, "source shape: only 1"):
                scraper.validate_source_shape(
                    {"123456": "Approved"}, "2026-12-01", [], self.TODAY)

    def test_rejects_unexpected_decision(self):
        with patch("scraper.MIN_SOURCE_ROWS", 1):
            with self.assertRaisesRegex(ValueError, "unexpected decisions"):
                scraper.validate_source_shape(
                    {"123456": "Maybe"}, "2026-12-01", [], self.TODAY)

    def test_rejects_future_and_stale_report_dates(self):
        with patch("scraper.MIN_SOURCE_ROWS", 1):
            with self.assertRaisesRegex(ValueError, "future report date"):
                scraper.validate_source_shape(
                    {"123456": "Approved"}, "2026-12-02", [], self.TODAY)
            with self.assertRaisesRegex(ValueError, "older than the allowed"):
                scraper.validate_source_shape(
                    {"123456": "Approved"}, "2026-11-20", [], self.TODAY)

    def test_accepts_a_late_file_that_is_still_the_newest_on_offer(self):
        # Item 238: an older file that is still the newest on offer is a quiet
        # office, not a fault. The run keeps the last snapshot and records the
        # gap instead of failing the morning.
        with patch("scraper.MIN_SOURCE_ROWS", 1):
            out = io.StringIO()
            with redirect_stdout(out):
                scraper.validate_source_shape(
                    {"123456": "Approved"}, "2026-11-20", [], self.TODAY,
                    stored_report_date="2026-11-20")
                scraper.validate_source_shape(
                    {"123456": "Approved"}, "2026-11-20", [], self.TODAY,
                    stored_report_date="2026-11-19")
        line = out.getvalue().strip().splitlines()[-1]
        self.assertIn("not a fault", line)
        self.assertIn("recording the gap", line)

    def test_rejects_a_late_file_that_went_backwards(self):
        with patch("scraper.MIN_SOURCE_ROWS", 1):
            with self.assertRaisesRegex(ValueError, "went backwards.*a fault"):
                scraper.validate_source_shape(
                    {"123456": "Approved"}, "2026-11-20", [], self.TODAY,
                    stored_report_date="2026-11-30")

    def test_rejects_a_late_file_with_no_stored_date_to_compare(self):
        with patch("scraper.MIN_SOURCE_ROWS", 1):
            with self.assertRaisesRegex(ValueError, "no stored report date.*a fault"):
                scraper.validate_source_shape(
                    {"123456": "Approved"}, "2026-11-20", [], self.TODAY)

    def test_rejects_a_smaller_cumulative_file(self):
        existing = [["2026-11-30", "123456", "Approved"],
                    ["2026-11-30", "123457", "Refused"]]
        with patch("scraper.MIN_SOURCE_ROWS", 1):
            with self.assertRaisesRegex(ValueError, "cumulative regression"):
                scraper.validate_cumulative_source(
                    existing, {"123456": "Approved"}, "2026-11-30")

    def test_rejects_an_older_report_date(self):
        existing = [["2026-11-30", "123456", "Approved"]]
        with self.assertRaisesRegex(ValueError, "report 2026-11-29"):
            scraper.validate_cumulative_source(
                existing, {"123456": "Approved"}, "2026-11-29",
                stored_report_date="2026-11-30")

    def test_push_new_rows_does_not_duplicate_a_date_irl_pair(self):
        rows = [["2026-12-01", "123456", "Approved"]]
        scraper.push_new_rows(rows, [
            {"date": "2026-12-01", "irl": "123456", "decision": "Refused"},
            {"date": "2026-12-01", "irl": "123457", "decision": "Approved"},
        ])
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0], ["2026-12-01", "123456", "Approved"])


class RealLateWindowTests(unittest.TestCase):
    """Item 238 on the real files: the 13 December run, and a real regression.

    The row shapes come from the committed decision files themselves, parsed
    the way the scraper parses them, not from a hand-written stub.
    """

    ROOT = Path(__file__).resolve().parent
    INDEX = ROOT / "data" / "source-artifacts" / "index.json"
    # The run that issue #478 reports: 13 December 2026, 23:29 UTC. The
    # scraper compares dates in IST, where that run was already 14 December,
    # so its window ended at 11 December and it refused the 10 December file.
    TODAY = ist("2026-12-14", hour=5)

    def _index(self):
        return json.loads(self.INDEX.read_text(encoding="utf-8"))["artifacts"]

    def _rows(self, report_date):
        entry = next(
            item for item in self._index()
            if item.get("office") == "new-delhi" and item.get("report_date") == report_date
        )
        raw = pd.read_excel(
            io.BytesIO((self.ROOT / "data" / entry["file"]).read_bytes()),
            engine="odf", header=None)
        header = scraper.find_header_row(raw)
        df = raw.iloc[header + 1:].copy()
        df.columns = raw.iloc[header]
        df = df.reset_index(drop=True)
        app_col, decision_col = scraper.detect_columns(df)
        rows = {}
        for _, row in df.iterrows():
            irl = str(row[app_col]).strip()
            decision = str(row[decision_col]).strip()
            if (not irl or irl.lower() == "nan" or not decision
                    or decision.lower() == "nan"
                    or scraper.looks_like_header(irl, decision)):
                continue
            rows[irl] = decision
        return rows

    def test_the_13_december_file_passes_and_records_the_gap(self):
        rows = self._rows("2026-12-10")
        self.assertGreater(len(rows), scraper.MIN_SOURCE_ROWS)
        out = io.StringIO()
        with redirect_stdout(out):
            scraper.validate_source_shape(
                rows, "2026-12-10", [], self.TODAY,
                stored_report_date="2026-12-10")
        line = out.getvalue().strip().splitlines()[-1]
        self.assertIn("2026-12-10", line)
        self.assertIn("still the newest on offer", line)
        self.assertIn("not a fault", line)

    def test_a_real_older_file_is_still_a_fault(self):
        rows = self._rows("2026-12-09")
        with self.assertRaisesRegex(ValueError, "went backwards.*a fault"):
            scraper.validate_source_shape(
                rows, "2026-12-09", [], self.TODAY,
                stored_report_date="2026-12-10")

    def test_the_stored_date_falls_back_to_the_committed_index(self):
        newest = max(
            item["report_date"] for item in self._index()
            if item.get("office") == "new-delhi" and item.get("report_date")
        )
        with patch.object(scraper, "_meta_path", lambda: Path("/nonexistent/meta.json")):
            self.assertEqual(scraper._stored_file_date(), newest)

if __name__ == "__main__":
    unittest.main()
