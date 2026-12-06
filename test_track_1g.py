"""Unit tests for track_1g.py - ISD Stamp 1G parsing + JSON history logic."""

import json
import os
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import Mock, patch

import track_1g


def _response(status, body="", headers=None):
    """Stand-in for requests.Response with the fields the fetcher reads."""
    response = Mock()
    response.status_code = status
    response.text = body
    response.headers = headers or {}
    return response


def _json_response(payload, status=200, headers=None):
    """Stand-in for a JSON API response."""
    response = _response(status, json.dumps(payload), headers)
    response.json.return_value = payload
    return response


class ParseDateTests(unittest.TestCase):
    def test_month_name_format(self):
        self.assertEqual(track_1g.parse_date("Stamp 1G 4 July 2026"),
                         date(2026, 7, 4))

    def test_short_year_slash_format_current_isd_style(self):
        self.assertEqual(track_1g.parse_date("1G 04/07/26"), date(2026, 7, 4))

    def test_full_year_slash_format(self):
        self.assertEqual(track_1g.parse_date("1G 04/07/2026"), date(2026, 7, 4))

    def test_dash_and_dot_formats(self):
        self.assertEqual(track_1g.parse_date("1G 04-07-2026"), date(2026, 7, 4))
        self.assertEqual(track_1g.parse_date("1G 04.07.2026"), date(2026, 7, 4))

    def test_no_date_returns_none(self):
        self.assertIsNone(track_1g.parse_date("Stamp 1G processing times"))

    def test_invalid_date_returns_none(self):
        self.assertIsNone(track_1g.parse_date("1G 99/99/2026"))


class FindStamp1GDateTests(unittest.TestCase):
    TABLE_HTML = """
    <html><body><table>
      <tr><th>Permission</th><th>Date</th></tr>
      <tr><td>Stamp 1</td><td>01/06/26</td></tr>
      <tr><td>Stamp 1G</td><td>04/07/26</td></tr>
    </table></body></html>
    """

    def test_finds_date_in_table_row(self):
        self.assertEqual(track_1g.find_stamp_1g_date(self.TABLE_HTML),
                         date(2026, 7, 4))

    def test_finds_date_in_plain_text(self):
        html = "<html><body><p>Renewing Stamp 1G applications, currently processing 4 July 2026.</p></body></html>"
        self.assertEqual(track_1g.find_stamp_1g_date(html), date(2026, 7, 4))

    def test_missing_date_raises(self):
        with self.assertRaises(RuntimeError):
            track_1g.find_stamp_1g_date("<html><body><p>No dates here.</p></body></html>")


class FindAllStampDatesTests(unittest.TestCase):
    TABLEPRESS_HTML = """
    <html><body><table class="tablepress">
      <thead><tr><th>Stamp Category</th><th>Submission Date*</th></tr></thead>
      <tbody>
      <tr><td>1, 1H</td><td>29/07/26</td></tr>
      <tr><td>1G</td><td>04/07/26</td></tr>
      <tr><td>2, 2A, 1A</td><td>27/06/26</td></tr>
      <tr><td>4</td><td>13/07/26</td></tr>
      <tr><td>All other categories</td><td>02/08/26</td></tr>
      </tbody>
    </table></body></html>
    """

    def test_parses_every_category(self):
        self.assertEqual(
            track_1g.find_all_stamp_dates(self.TABLEPRESS_HTML),
            {"1, 1H": date(2026, 7, 29), "1G": date(2026, 7, 4),
             "2, 2A, 1A": date(2026, 6, 27), "4": date(2026, 7, 13),
             "Other": date(2026, 8, 2)})

    def test_falls_back_to_1g_finder(self):
        html = ("<html><body><p>Renewing Stamp 1G applications, "
                "currently processing 4 July 2026.</p></body></html>")
        self.assertEqual(track_1g.find_all_stamp_dates(html),
                         {"1G": date(2026, 7, 4)})

    def test_raises_when_nothing_found(self):
        with self.assertRaises(RuntimeError):
            track_1g.find_all_stamp_dates(
                "<html><body><p>No dates here.</p></body></html>")

    def test_normalize_category(self):
        self.assertEqual(track_1g.normalize_category("  Stamp 1G "), "1G")
        self.assertEqual(track_1g.normalize_category("All other categories"), "Other")


class SourceArchiveTests(unittest.TestCase):
    HTML = "<html><body><p>ISD changed the page; no table here.</p></body></html>"

    def test_parse_failure_still_commits_the_raw_page_and_exits_red(self):
        # The archive write happens before find_all_stamp_dates(), so a broken
        # parser must leave the fetched page behind while the run fails and a
        # flagged placeholder keeps the day from becoming a hole.
        for source in ("live", "archive"):
            with self.subTest(source=source), tempfile.TemporaryDirectory() as tmp:
                data_file = Path(tmp) / "stamp_1g.json"
                observed = datetime(2026, 12, 1, 18, 10,
                                    tzinfo=timezone.utc)
                with patch.object(track_1g, "DATA_FILE", data_file), \
                     patch.object(track_1g, "fetch_isd_page",
                                  return_value=(self.HTML, observed, source)), \
                     patch.object(track_1g, "append_carried_forward_row",
                                  return_value=1) as carried, \
                     patch("sys.stdout"), patch("sys.stderr"):
                    with self.assertRaises(SystemExit) as raised:
                        track_1g.main([])

                self.assertEqual(raised.exception.code, 1)
                carried.assert_called_once_with()
                archived = list(
                    (Path(tmp) / "source-artifacts" / "stamp-1g")
                    .glob("*.html"))
                self.assertEqual(len(archived), 1)
                self.assertEqual(archived[0].read_text(encoding="utf-8"),
                                 self.HTML)

    def test_identical_bytes_are_stored_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            observed = datetime(2026, 12, 1, 18, 10,
                                tzinfo=timezone.utc)
            first = track_1g._archive_source_html(
                self.HTML, observed, data_dir=tmp)
            second = track_1g._archive_source_html(
                self.HTML, observed, data_dir=tmp)
            self.assertEqual(first, second)
            self.assertEqual(
                len(list((Path(tmp) / "source-artifacts" / "stamp-1g")
                         .glob("*.html"))), 1)

    def test_successful_parse_still_archives_the_page(self):
        with tempfile.TemporaryDirectory() as tmp:
            data_file = Path(tmp) / "stamp_1g.json"
            observed = datetime(2026, 12, 1, 18, 10,
                                tzinfo=timezone.utc)
            with patch.object(track_1g, "DATA_FILE", data_file), \
                 patch.object(track_1g, "fetch_isd_page",
                              return_value=(FindAllStampDatesTests.TABLEPRESS_HTML,
                                            observed, "live")), \
                 patch.object(track_1g, "append_tracking_rows", return_value=1), \
                 patch("sys.stdout"), patch("sys.stderr"):
                track_1g.main([])

            archived = list(
                (Path(tmp) / "source-artifacts" / "stamp-1g").glob("*.html"))
            self.assertEqual(len(archived), 1)
            self.assertEqual(archived[0].read_text(encoding="utf-8"),
                             FindAllStampDatesTests.TABLEPRESS_HTML)


class HistoryTests(unittest.TestCase):
    def test_append_and_dedupe_by_run_date_and_category(self):
        with patch.object(track_1g, "load_history", return_value=[]), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_tracking_rows(
                {"1G": date(2026, 7, 4), "4": date(2026, 7, 13)},
                today=date(2026, 9, 9))
            self.assertEqual(added, 2)
            rows = save.call_args.args[0]
            by_cat = {r["category"]: r for r in rows}
            self.assertEqual(by_cat["1G"]["lag_days"], 67)
            self.assertAlmostEqual(by_cat["1G"]["lag_weeks"], 9.57)
            self.assertEqual(by_cat["4"]["processing_date"], "2026-07-13")

    def test_same_run_date_and_same_values_skipped(self):
        existing = [{"run_date": "2026-09-09", "category": "1G",
                     "run_time": "08:00:00",
                     "processing_date": "2026-07-04",
                     "lag_days": 67, "lag_weeks": 9.57}]
        with patch.object(track_1g, "load_history", return_value=existing), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_tracking_rows(
                {"1G": date(2026, 7, 4)}, today=date(2026, 9, 9),
                observed_at=datetime(2026, 9, 9, 12, 0))
            self.assertEqual(added, 0)
            save.assert_not_called()

    def test_later_read_corrects_the_same_day_row(self):
        # The page can move after the first run: the 08:31 row must not keep a
        # date ISD replaced by the afternoon capture.
        existing = [{"run_date": "2026-09-09", "category": "1G",
                     "run_time": "08:00:00",
                     "processing_date": "2026-07-04",
                     "lag_days": 67, "lag_weeks": 9.57}]
        with patch.object(track_1g, "load_history", return_value=existing), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_tracking_rows(
                {"1G": date(2026, 7, 5)}, today=date(2026, 9, 9),
                observed_at=datetime(2026, 9, 9, 12, 0))
            self.assertEqual(added, 1)
            row = save.call_args.args[0][0]
            self.assertEqual(row["processing_date"], "2026-07-05")
            self.assertEqual(row["lag_days"], 66)
            self.assertEqual(len(save.call_args.args[0]), 1)

    def test_older_read_does_not_rewind_the_row(self):
        existing = [{"run_date": "2026-09-09", "category": "1G",
                     "run_time": "17:00:00",
                     "processing_date": "2026-07-05",
                     "lag_days": 66, "lag_weeks": 9.43}]
        with patch.object(track_1g, "load_history", return_value=existing), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_tracking_rows(
                {"1G": date(2026, 7, 4)}, today=date(2026, 9, 9),
                observed_at=datetime(2026, 9, 9, 9, 0))
            self.assertEqual(added, 0)
            save.assert_not_called()

    def test_same_day_ordering_compares_utc_instants_not_wall_clock(self):
        # 18:30 in UTC+05:30 is 13:00 UTC: the same instant as the stored row,
        # so it must not overwrite it even though the local clock string is
        # later. 19:00 IST is 13:30 UTC and must overwrite with UTC time.
        existing = [{"run_date": "2026-09-09", "category": "1G",
                     "run_time": "13:00:00",
                     "processing_date": "2026-07-05",
                     "lag_days": 66, "lag_weeks": 9.43}]
        ist = timezone(timedelta(hours=5, minutes=30))
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_tracking_rows(
                {"1G": date(2026, 7, 4)}, today=date(2026, 9, 9),
                observed_at=datetime(2026, 9, 9, 18, 30, tzinfo=ist))
            self.assertEqual(added, 0)
            save.assert_not_called()

        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_tracking_rows(
                {"1G": date(2026, 7, 4)}, today=date(2026, 9, 9),
                observed_at=datetime(2026, 9, 9, 19, 0, tzinfo=ist))
            self.assertEqual(added, 1)
            row = save.call_args.args[0][0]
            self.assertEqual(row["run_time"], "13:30:00")
            self.assertEqual(row["processing_date"], "2026-07-04")

    def test_legacy_rows_without_category_count_as_1g(self):
        existing = [{"run_date": "2026-09-09",
                     "processing_date": "2026-07-04",
                     "lag_days": 67, "lag_weeks": 9.57}]
        with patch.object(track_1g, "load_history", return_value=existing), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_tracking_rows(
                {"1G": date(2026, 7, 4)}, today=date(2026, 9, 9))
        self.assertEqual(added, 0)
        save.assert_not_called()

    def test_legacy_empty_category_counts_as_1g(self):
        existing = [{"run_date": "2026-09-09", "category": "",
                     "processing_date": "2026-07-04",
                     "lag_days": 67, "lag_weeks": 9.57}]
        with patch.object(track_1g, "load_history", return_value=existing), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_tracking_rows(
                {"1G": date(2026, 7, 4)}, today=date(2026, 9, 9))
        self.assertEqual(added, 0)
        save.assert_not_called()

    def test_stalled_processing_date_still_recorded_next_day(self):
        # Flat stretches matter for projections - a new run date always appends.
        existing = [{"run_date": "2026-09-08", "category": "1G",
                     "processing_date": "2026-07-04",
                     "lag_days": 66, "lag_weeks": 9.43}]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_tracking_rows(
                {"1G": date(2026, 7, 4)}, today=date(2026, 9, 9))
            self.assertEqual(added, 1)
            self.assertEqual(len(save.call_args.args[0]), 2)

    def test_carried_forward_row_uses_the_last_real_date(self):
        # A blocked day still gets a dated row, built from the newest real
        # observation rather than from a placeholder carried the day before.
        existing = [
            {"run_date": "2026-11-29", "category": "1G",
             "processing_date": "2026-10-01", "lag_days": 59,
             "lag_weeks": 8.43},
            {"run_date": "2026-11-30", "category": "1G",
             "processing_date": "2026-10-03", "lag_days": 58,
             "lag_weeks": 8.29, "carried_forward": True},
        ]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_carried_forward_row(today=date(2026, 12, 1))
        # The new day plus the older placeholder that run labelled.
        self.assertEqual(added, 2)
        row = save.call_args.args[0][-1]
        self.assertEqual(row["run_date"], "2026-12-01")
        self.assertEqual(row["processing_date"], "2026-10-01")
        self.assertEqual(row["lag_days"], 61)
        self.assertTrue(row["carried_forward"])

    def test_blocked_run_labels_its_own_row_with_provenance(self):
        # The blocked path writes the row and the label together: no carried
        # row can exist without estimate_from, and no separate backfill runs.
        existing = [{"run_date": "2026-11-29", "run_time": "08:00:00",
                     "category": "1G", "processing_date": "2026-10-01",
                     "lag_days": 59, "lag_weeks": 8.43}]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_carried_forward_row(today=date(2026, 12, 1))
        self.assertEqual(added, 1)
        row = save.call_args.args[0][-1]
        self.assertEqual(row["estimate_from"], "2026-11-29")
        self.assertNotIn("estimate", row)
        self.assertNotIn("note", row)

    def test_blocked_run_labels_a_placeholder_written_before_the_field_existed(self):
        # A carried row from an older version has no estimate_from. The next
        # blocked run labels it in place, with no separate backfill command.
        existing = [
            {"run_date": "2026-11-28", "category": "1G",
             "processing_date": "2026-10-01", "lag_days": 58,
             "lag_weeks": 8.29},
            {"run_date": "2026-11-29", "category": "1G",
             "processing_date": "2026-10-01", "lag_days": 59,
             "lag_weeks": 8.43, "carried_forward": True},
        ]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_carried_forward_row(today=date(2026, 11, 30))
        # Today's row plus the repaired placeholder.
        self.assertEqual(added, 2)
        saved = save.call_args.args[0]
        labelled = next(r for r in saved if r["run_date"] == "2026-11-29")
        self.assertEqual(labelled["estimate_from"], "2026-11-28")
        self.assertNotIn("estimate", labelled)
        self.assertNotIn("note", labelled)
        # One row per run date: labelling repairs a row in place.
        self.assertEqual(
            sum(1 for r in saved if r["run_date"] == "2026-11-29"), 1)

    def test_a_second_blocked_run_changes_nothing(self):
        rows = [
            {"run_date": "2026-11-29", "run_time": "08:00:00",
             "category": "1G", "processing_date": "2026-10-01",
             "lag_days": 59, "lag_weeks": 8.43},
            {"run_date": "2026-12-01", "run_time": "08:00:00",
             "category": "1G", "processing_date": "2026-10-01",
             "lag_days": 61, "lag_weeks": 8.71,
             "carried_forward": True, "estimate_from": "2026-11-29"},
        ]
        with patch.object(track_1g, "load_history", return_value=list(rows)), \
             patch.object(track_1g, "save_history") as save:
            again = track_1g.append_carried_forward_row(
                today=date(2026, 12, 1),
                observed_at=datetime(2026, 12, 1, 12, 0))
        self.assertEqual(again, 0)
        save.assert_not_called()

    def test_carried_forward_row_writes_every_verified_category(self):
        # The stale archive path used to pass its own category map here, so a
        # category absent from that capture silently lost its placeholder.
        existing = [
            {"run_date": "2026-11-29", "category": "1G",
             "processing_date": "2026-10-01", "lag_days": 59,
             "lag_weeks": 8.43},
            {"run_date": "2026-11-30", "category": "1G",
             "processing_date": "2026-10-03", "lag_days": 58,
             "lag_weeks": 8.29},
            {"run_date": "2026-11-30", "category": "4",
             "processing_date": "2026-09-15", "lag_days": 76,
             "lag_weeks": 10.86},
        ]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_carried_forward_row(today=date(2026, 12, 1))
        self.assertEqual(added, 2)
        carried = {
            row["category"]: row
            for row in save.call_args.args[0]
            if row["run_date"] == "2026-12-01"
        }
        self.assertEqual(set(carried), {"1G", "4"})
        self.assertEqual(carried["1G"]["processing_date"], "2026-10-03")
        self.assertEqual(carried["4"]["processing_date"], "2026-09-15")

    def test_carried_forward_row_falls_back_past_a_corrupt_newest_row(self):
        existing = [
            {"run_date": "2026-11-29", "category": "1G",
             "processing_date": "2026-10-01", "lag_days": 59,
             "lag_weeks": 8.43},
            {"run_date": "2026-11-30", "category": "1G",
             "processing_date": "not-a-date", "lag_days": 0,
             "lag_weeks": 0},
        ]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_carried_forward_row(today=date(2026, 12, 1))
        self.assertEqual(added, 1)
        row = save.call_args.args[0][-1]
        self.assertEqual(row["processing_date"], "2026-10-01")

    def test_carried_forward_row_refreshes_a_stale_placeholder(self):
        existing = [
            {"run_date": "2026-11-30", "category": "1G",
             "processing_date": "2026-10-03", "lag_days": 58,
             "lag_weeks": 8.29},
            {"run_date": "2026-12-01", "category": "1G",
             "processing_date": "2026-09-29", "lag_days": 63,
             "lag_weeks": 9.0, "carried_forward": True},
        ]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_carried_forward_row(
                today=date(2026, 12, 1),
                observed_at=datetime(2026, 12, 1, 12, 0))
        self.assertEqual(added, 1)
        row = save.call_args.args[0][-1]
        self.assertEqual(row["processing_date"], "2026-10-03")
        self.assertEqual(row["lag_days"], 59)
        self.assertTrue(row["carried_forward"])

    def test_stale_archive_capture_cannot_rewind_the_carried_date(self):
        # An older archive read is refused by append_tracking_rows(). The
        # carried row then follows the verified 3 Oct date, not the 1 Oct
        # capture, so lag cannot jump backwards.
        existing = [{"run_date": "2026-11-30", "run_time": "18:00:00",
                     "category": "1G", "processing_date": "2026-10-03",
                     "lag_days": 58, "lag_weeks": 8.29}]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            earlier = track_1g.append_tracking_rows(
                {"1G": date(2026, 10, 1)}, today=date(2026, 11, 30),
                observed_at=datetime(2026, 11, 30, 17, 0))
            self.assertEqual(earlier, 0)
            carried = track_1g.append_carried_forward_row(
                today=date(2026, 12, 1),
                observed_at=datetime(2026, 12, 1, 12, 0))
        self.assertEqual(carried, 1)
        row = save.call_args.args[0][-1]
        self.assertEqual(row["processing_date"], "2026-10-03")
        self.assertEqual(row["lag_days"], 59)

    def test_older_capture_cannot_replace_a_carried_row(self):
        # The placeholder's run_time is later than the archive capture. A
        # capture from before it must not clear carried_forward or rewind the
        # copied date; this was the gap in the original test above.
        existing = [{"run_date": "2026-12-01", "run_time": "12:00:00",
                     "category": "1G", "processing_date": "2026-10-03",
                     "lag_days": 59, "lag_weeks": 8.43,
                     "carried_forward": True}]
        with patch.object(track_1g, "load_history", return_value=existing), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_tracking_rows(
                {"1G": date(2026, 10, 1)}, today=date(2026, 12, 1),
                observed_at=datetime(2026, 12, 1, 11, 0))
        self.assertEqual(added, 0)
        save.assert_not_called()

    def test_carried_forward_row_is_not_written_twice(self):
        existing = [{"run_date": "2026-12-01", "category": "1G",
                     "processing_date": "2026-10-01", "lag_days": 61,
                     "lag_weeks": 8.71, "carried_forward": True}]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_carried_forward_row(today=date(2026, 12, 1))
        self.assertEqual(added, 0)
        save.assert_not_called()

    def test_real_observation_replaces_a_carried_forward_row(self):
        existing = [{"run_date": "2026-12-01", "category": "1G",
                     "processing_date": "2026-10-01", "lag_days": 61,
                     "lag_weeks": 8.71, "carried_forward": True}]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_tracking_rows(
                {"1G": date(2026, 10, 5)}, today=date(2026, 12, 1))
        self.assertEqual(added, 1)
        row = save.call_args.args[0][0]
        self.assertEqual(row["processing_date"], "2026-10-05")
        self.assertEqual(row["lag_days"], 57)
        self.assertNotIn("carried_forward", row)

    def test_automated_row_clears_manual_metadata_when_it_replaces_it(self):
        existing = [{"run_date": "2026-12-01", "run_time": "12:30:00",
                     "category": "1G", "processing_date": "2026-10-01",
                     "lag_days": 61, "lag_weeks": 8.71, "manual": True,
                     "operator": "Parth", "note": "Read on the ISD page"}]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_tracking_rows(
                {"1G": date(2026, 10, 5)}, today=date(2026, 12, 1),
                observed_at=datetime(2026, 12, 1, 18, 0))

        self.assertEqual(added, 1)
        row = save.call_args.args[0][0]
        self.assertEqual(row["processing_date"], "2026-10-05")
        self.assertEqual(row["run_time"], "18:00:00")
        self.assertNotIn("manual", row)
        self.assertNotIn("operator", row)
        self.assertNotIn("note", row)

    def test_archive_rows_use_the_capture_time(self):
        # A cached copy must not look like a fresh observation: run_date and
        # run_time both come from the capture, not from the runner's clock.
        captured = datetime(2026, 11, 30, 17, 0, 37, tzinfo=timezone.utc)
        with patch.object(track_1g, "load_history", return_value=[]), \
             patch.object(track_1g, "save_history") as save:
            track_1g.append_tracking_rows(
                {"1G": date(2026, 10, 2)}, today=captured.date(),
                observed_at=captured)
        row = save.call_args.args[0][0]
        self.assertEqual(row["run_date"], "2026-11-30")
        self.assertEqual(row["run_time"], "17:00:37")
        self.assertEqual(row["lag_days"], 59)

    def test_save_sorts_by_run_date(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "data" / "stamp_1g.json"
            with patch.object(track_1g, "DATA_FILE", target):
                track_1g.save_history([
                    {"run_date": "2026-09-09"},
                    {"run_date": "2026-09-07"},
                ])
                saved = json.loads(target.read_text(encoding="utf-8"))
                self.assertEqual([r["run_date"] for r in saved],
                                 ["2026-09-07", "2026-09-09"])


class ManualObservationTests(unittest.TestCase):
    def test_manual_observation_replaces_a_carried_placeholder(self):
        existing = [{"run_date": "2026-12-01", "category": "1G",
                     "run_time": "08:00:00",
                     "processing_date": "2026-10-01", "lag_days": 61,
                     "lag_weeks": 8.71, "carried_forward": True}]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.record_manual_observation(
                "2026-10-05", operator="Parth",
                note="Read on the ISD page", today=date(2026, 12, 1),
                observed_at=datetime(2026, 12, 1, 12, 30))

        self.assertEqual(added, 1)
        row = save.call_args.args[0][0]
        self.assertEqual(row["run_date"], "2026-12-01")
        self.assertEqual(row["run_time"], "12:30:00")
        self.assertEqual(row["processing_date"], "2026-10-05")
        self.assertEqual(row["lag_days"], 57)
        self.assertTrue(row["manual"])
        self.assertEqual(row["operator"], "Parth")
        self.assertEqual(row["note"], "Read on the ISD page")
        self.assertNotIn("carried_forward", row)

    def test_manual_observation_does_not_overwrite_a_real_row(self):
        existing = [{"run_date": "2026-12-01", "category": "1G",
                     "run_time": "08:00:00",
                     "processing_date": "2026-10-01", "lag_days": 61,
                     "lag_weeks": 8.71}]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.record_manual_observation(
                "2026-10-05", operator="Parth", today=date(2026, 12, 1),
                observed_at=datetime(2026, 12, 1, 12, 30))

        self.assertEqual(added, 0)
        save.assert_not_called()

    def test_manual_observation_rejects_an_older_verified_date(self):
        existing = [{"run_date": "2026-11-30", "category": "1G",
                     "processing_date": "2026-10-05", "lag_days": 56,
                     "lag_weeks": 8.0}]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            with self.assertRaisesRegex(ValueError, "older than the newest verified"):
                track_1g.record_manual_observation(
                    "2026-10-01", operator="Parth", today=date(2026, 12, 1),
                    observed_at=datetime(2026, 12, 1, 12, 30))

        save.assert_not_called()

    def test_manual_observation_can_record_a_reviewed_past_run_date(self):
        with patch.object(track_1g, "load_history", return_value=[]), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.record_manual_observation(
                "2026-10-02", operator="Parth",
                note="read the archived 5 December capture",
                run_date="2026-12-05",
                observed_at=datetime(2026, 12, 6, 9, 0))

        self.assertEqual(added, 1)
        row = save.call_args.args[0][0]
        self.assertEqual(row["run_date"], "2026-12-05")
        self.assertEqual(row["run_time"], "09:00:00")
        self.assertEqual(row["lag_days"], 64)
        self.assertTrue(row["manual"])

    def test_manual_observation_requires_a_note_when_backdated(self):
        with patch.object(track_1g, "load_history", return_value=[]), \
             patch.object(track_1g, "save_history") as save:
            with self.assertRaisesRegex(ValueError, "requires a note"):
                track_1g.record_manual_observation(
                    "2026-10-02", operator="Parth",
                    run_date="2026-12-05",
                    observed_at=datetime(2026, 12, 6, 9, 0))

        save.assert_not_called()

    def test_manual_observation_rejects_a_future_run_date(self):
        with patch.object(track_1g, "load_history", return_value=[]), \
             patch.object(track_1g, "save_history") as save:
            with self.assertRaisesRegex(ValueError, "run date.*future"):
                track_1g.record_manual_observation(
                    "2026-10-02", operator="Parth", note="read the page",
                    run_date="2026-12-07",
                    observed_at=datetime(2026, 12, 6, 9, 0))

        save.assert_not_called()

    def test_manual_observation_rejects_a_future_date(self):
        with patch.object(track_1g, "load_history", return_value=[]), \
             patch.object(track_1g, "save_history") as save:
            with self.assertRaisesRegex(ValueError, "in the future"):
                track_1g.record_manual_observation(
                    "2026-12-02", operator="Parth", today=date(2026, 12, 1),
                    observed_at=datetime(2026, 12, 1, 12, 30))

        save.assert_not_called()


class ChallengeDetectionTests(unittest.TestCase):
    def test_normal_page_is_not_a_challenge(self):
        self.assertIsNone(track_1g._challenge_reason(
            _response(200, "<html><table>1G</table></html>")))

    def test_cf_mitigated_header_is_a_challenge(self):
        reason = track_1g._challenge_reason(
            _response(403, "<html>blocked</html>", {"cf-mitigated": "challenge"}))
        self.assertIn("Cloudflare challenge", reason)

    def test_interstitial_body_is_a_challenge_even_on_200(self):
        reason = track_1g._challenge_reason(
            _response(200, "<title>Just a moment...</title>"))
        self.assertIn("Cloudflare challenge", reason)

    def test_plain_error_status_is_reported(self):
        self.assertEqual(track_1g._challenge_reason(_response(503, "busy")),
                         "HTTP 503")


class ArchiveIndexTests(unittest.TestCase):
    def test_newest_http_200_capture_is_used(self):
        index = [
            ["timestamp", "statuscode"],
            ["20261129161833", "200"],
            ["20261130090038", "200"],
            ["20261130170037", "200"],
            ["20261130175959", "503"],
        ]
        response = _response(200)
        response.json.return_value = index
        with patch.object(track_1g.requests, "get", return_value=response):
            captured = track_1g.latest_archive_capture()
        self.assertEqual(captured, datetime(2026, 11, 30, 17, 0, 37,
                                            tzinfo=timezone.utc))

    def test_no_capture_returns_none(self):
        response = _response(200)
        response.json.return_value = []
        with patch.object(track_1g.requests, "get", return_value=response):
            self.assertIsNone(track_1g.latest_archive_capture())

    def test_non_json_index_is_reported(self):
        response = _response(200)
        response.json.side_effect = ValueError("not json")
        with patch.object(track_1g.requests, "get", return_value=response):
            with self.assertRaises(track_1g.IsdFetchError):
                track_1g.latest_archive_capture()


class FetchFallbackTests(unittest.TestCase):
    TABLE = FindAllStampDatesTests.TABLEPRESS_HTML

    def test_live_page_used_when_available(self):
        before = datetime.now(timezone.utc).date()
        with patch.object(track_1g.requests, "get",
                          return_value=_response(200, self.TABLE)) as get:
            html, observed_at, source = track_1g.fetch_isd_page()
        after = datetime.now(timezone.utc).date()
        self.assertEqual(source, "live")
        self.assertEqual(html, self.TABLE)
        # The live observation is stamped in UTC, even on a non-UTC runner.
        self.assertIn(observed_at.date(), {before, after})
        self.assertEqual(observed_at.utcoffset(), timedelta(0))
        self.assertEqual(get.call_count, 1)

    def test_blocked_page_falls_back_to_newest_capture(self):
        captured = datetime.now(timezone.utc) - timedelta(hours=2)
        responses = [
            _response(403, "<title>Just a moment...</title>",
                      {"cf-mitigated": "challenge"}),
            _response(200, self.TABLE),
        ]
        with patch.object(track_1g, "latest_archive_capture",
                          return_value=captured), \
             patch.object(track_1g.requests, "get",
                          side_effect=responses) as get:
            html, observed_at, source = track_1g.fetch_isd_page()
        self.assertEqual(source, "archive")
        self.assertEqual(html, self.TABLE)
        self.assertEqual(observed_at, captured)
        self.assertIn(captured.strftime("%Y%m%d%H%M%S"),
                      get.call_args.args[0])
        self.assertIn("id_", get.call_args.args[0])

    def test_stale_capture_falls_back_to_save_page_now(self):
        # A blocked final attempt with only an old crawler copy asks Save Page
        # Now for a current capture instead of waiting for the next crawl.
        captured = datetime.now(timezone.utc) - timedelta(hours=40)
        saved_at = datetime.now(timezone.utc).replace(microsecond=0)
        responses = [
            _response(403, "<title>Just a moment...</title>",
                      {"cf-mitigated": "challenge"}),
            _response(200, self.TABLE),
        ]
        with patch.object(track_1g, "is_final_attempt", return_value=True), \
             patch.object(track_1g, "latest_archive_capture",
                          side_effect=[captured, saved_at]), \
             patch.object(track_1g, "save_page_now",
                          return_value=saved_at) as save, \
             patch.object(track_1g.requests, "get",
                          side_effect=responses) as get:
            html, observed_at, source = track_1g.fetch_isd_page()
        self.assertEqual(source, "archive")
        self.assertEqual(html, self.TABLE)
        self.assertEqual(observed_at, saved_at)
        save.assert_called_once_with()
        self.assertEqual(get.call_count, 2)
        self.assertIn(saved_at.strftime("%Y%m%d%H%M%S"),
                      get.call_args_list[1].args[0])

    def test_final_attempt_with_no_archive_capture_uses_spn(self):
        # This is the 2026-12-01 case: CDX has no capture at all for the day.
        saved_at = datetime.now(timezone.utc).replace(microsecond=0)
        responses = [
            _response(403, "<title>Just a moment...</title>",
                      {"cf-mitigated": "challenge"}),
            _response(200, self.TABLE),
        ]
        with patch.object(track_1g, "is_final_attempt", return_value=True), \
             patch.object(track_1g, "latest_archive_capture",
                          side_effect=[None, saved_at]), \
             patch.object(track_1g, "save_page_now",
                          return_value=saved_at) as save, \
             patch.object(track_1g.requests, "get",
                          side_effect=responses):
            html, observed_at, source = track_1g.fetch_isd_page()
        self.assertEqual(source, "archive")
        self.assertEqual(html, self.TABLE)
        self.assertEqual(observed_at, saved_at)
        save.assert_called_once_with()

    def test_spn_capture_is_reread_from_cdx_when_the_index_lags(self):
        # SPN success is not the page HTML. The new capture must appear through
        # latest_archive_capture() before it is fetched and parsed.
        captured = datetime.now(timezone.utc) - timedelta(hours=40)
        saved_at = datetime.now(timezone.utc).replace(microsecond=0)
        responses = [
            _response(403, "<title>Just a moment...</title>",
                      {"cf-mitigated": "challenge"}),
            _response(200, self.TABLE),
        ]
        with patch.object(track_1g, "is_final_attempt", return_value=True), \
             patch.object(track_1g, "latest_archive_capture",
                          side_effect=[captured, captured, saved_at]) as index, \
             patch.object(track_1g, "save_page_now", return_value=saved_at), \
             patch.object(track_1g.requests, "get",
                          side_effect=responses) as get, \
             patch.object(track_1g.time, "sleep") as sleep:
            html, observed_at, source = track_1g.fetch_isd_page()
        self.assertEqual(source, "archive")
        self.assertEqual(html, self.TABLE)
        self.assertEqual(observed_at, saved_at)
        self.assertEqual(index.call_count, 3)
        sleep.assert_called_once_with(
            track_1g.SAVE_PAGE_NOW_INDEX_POLL_INTERVAL_SECONDS)
        self.assertIn(saved_at.strftime("%Y%m%d%H%M%S"),
                      get.call_args_list[1].args[0])

    def test_cdx_capture_older_than_the_spn_job_is_not_accepted(self):
        # A same-day capture from before the SPN job is an earlier crawler
        # copy, not the capture the job just produced. Waiting on it would
        # parse the old table and report the day as already recorded.
        saved_at = datetime(2026, 12, 1, 18, 10, tzinfo=timezone.utc)
        older = saved_at - timedelta(minutes=5)
        with patch.object(track_1g, "latest_archive_capture",
                          return_value=older), \
             patch.object(track_1g.time, "sleep"):
            with self.assertRaises(track_1g.IsdFetchError):
                track_1g._wait_for_archive_capture(saved_at)

    def test_early_attempt_does_not_use_save_page_now(self):
        captured = datetime.now(timezone.utc) - timedelta(hours=40)
        with patch.object(track_1g, "is_final_attempt", return_value=False), \
             patch.object(track_1g, "latest_archive_capture",
                          return_value=captured), \
             patch.object(track_1g, "save_page_now") as save, \
             patch.object(track_1g.requests, "get",
                          return_value=_response(
                              403, "<title>Just a moment...</title>",
                              {"cf-mitigated": "challenge"})):
            with self.assertRaises(track_1g.IsdFetchError):
                track_1g.fetch_isd_page()
        save.assert_not_called()

    def test_refused_save_page_now_does_not_fall_back_to_older_capture(self):
        # Even a capture inside MAX_ARCHIVE_AGE is not today's observation.
        # A refused SPN job must stop the run, not parse that older table and
        # let the workflow look successful.
        now = datetime(2026, 12, 1, 18, 10, tzinfo=timezone.utc)
        captured = now - timedelta(hours=20)
        refusal = track_1g.IsdFetchError(
            "the Internet Archive refused Save Page Now with HTTP 429. "
            "Nothing was written; check the page manually")
        with patch.object(track_1g, "datetime") as clock, \
             patch.object(track_1g, "is_final_attempt", return_value=True), \
             patch.object(track_1g, "latest_archive_capture",
                          return_value=captured), \
             patch.object(track_1g, "save_page_now", side_effect=refusal), \
             patch.object(track_1g.requests, "get",
                          return_value=_response(
                              403, "<title>Just a moment...</title>",
                              {"cf-mitigated": "challenge"})) as get:
            clock.now.return_value = now
            with self.assertRaises(track_1g.IsdFetchError) as raised:
                track_1g.fetch_isd_page()
        message = str(raised.exception)
        self.assertIn("live page answered", message)
        self.assertIn("Save Page Now", message)
        self.assertIn("refused", message)
        self.assertIn("HTTP 429", message)
        self.assertIn("Nothing was written", message)
        self.assertEqual(get.call_count, 1)  # the older copy is never fetched

    def test_save_page_now_refusal_is_reported_when_no_capture_exists(self):
        refusal = track_1g.IsdFetchError(
            "the Internet Archive refused Save Page Now with HTTP 403. "
            "Nothing was written; check the page manually")
        with patch.object(track_1g, "is_final_attempt", return_value=True), \
             patch.object(track_1g, "latest_archive_capture",
                          return_value=None), \
             patch.object(track_1g, "save_page_now", side_effect=refusal), \
             patch.object(track_1g.requests, "get",
                          return_value=_response(
                              403, "<title>Just a moment...</title>",
                              {"cf-mitigated": "challenge"})):
            with self.assertRaises(track_1g.IsdFetchError) as raised:
                track_1g.fetch_isd_page()
        message = str(raised.exception)
        self.assertIn("live page answered", message)
        self.assertIn("Save Page Now", message)
        self.assertIn("HTTP 403", message)
        self.assertIn("page manually", message)

    def test_challenged_archive_copy_is_reported(self):
        captured = datetime.now(timezone.utc) - timedelta(hours=1)
        responses = [
            _response(403, "<title>Just a moment...</title>",
                      {"cf-mitigated": "challenge"}),
            _response(403, "<title>Just a moment...</title>",
                      {"cf-mitigated": "challenge"}),
        ]
        with patch.object(track_1g, "latest_archive_capture",
                          return_value=captured), \
             patch.object(track_1g.requests, "get", side_effect=responses):
            with self.assertRaises(track_1g.IsdFetchError) as raised:
                track_1g.fetch_isd_page()
        self.assertIn("Internet Archive copy", str(raised.exception))


class SavePageNowTests(unittest.TestCase):
    CREDS = {
        "IA_ACCESS_KEY": "access-key",
        "IA_SECRET_KEY": "secret-key",
    }

    @staticmethod
    def _submit_response(job_id="spn2-test-job"):
        return _json_response({"url": track_1g.ISD_URL, "job_id": job_id})

    def test_submits_authenticated_job_and_polls_to_success(self):
        saved_at = datetime.now(timezone.utc).replace(microsecond=0)
        stamp = saved_at.strftime("%Y%m%d%H%M%S")
        pending = _json_response({"status": "pending",
                                  "job_id": "spn2-test-job"})
        success = _json_response({"status": "success",
                                  "job_id": "spn2-test-job",
                                  "timestamp": stamp})
        with patch.dict(os.environ, self.CREDS), \
             patch.object(track_1g.requests, "post",
                          return_value=self._submit_response()) as post, \
             patch.object(track_1g.requests, "get",
                          side_effect=[pending, success]) as get, \
             patch.object(track_1g.time, "sleep") as sleep, \
             patch("sys.stderr"):
            captured_at = track_1g.save_page_now()

        self.assertEqual(captured_at, saved_at)
        self.assertEqual(post.call_args.args[0], track_1g.SAVE_PAGE_NOW_URL)
        # Default SPN mode is 200-only. capture_all would store a Cloudflare
        # challenge as if it were the processing table.
        self.assertEqual(post.call_args.kwargs["data"], {
            "url": track_1g.ISD_URL,
        })
        headers = post.call_args.kwargs["headers"]
        self.assertEqual(headers["Authorization"],
                         "LOW access-key:secret-key")
        self.assertEqual(headers["Accept"], "application/json")
        status_url = get.call_args_list[0].args[0]
        self.assertTrue(status_url.startswith(
            track_1g.SAVE_PAGE_NOW_STATUS_URL.format(
                job_id="spn2-test-job")))
        self.assertRegex(status_url, r"\?timestamp=\d+$")
        self.assertEqual(headers, get.call_args_list[0].kwargs["headers"])
        sleep.assert_called_once_with(
            track_1g.SAVE_PAGE_NOW_POLL_INTERVAL_SECONDS)

    def test_refusal_reports_status_and_retry_after(self):
        response = _response(429, "slow down", {"Retry-After": "7"})
        with patch.dict(os.environ, self.CREDS), \
             patch.object(track_1g.requests, "post", return_value=response):
            with self.assertRaises(track_1g.IsdFetchError) as raised:
                track_1g.save_page_now()
        message = str(raised.exception)
        self.assertIn("refused Save Page Now", message)
        self.assertIn("HTTP 429", message)
        self.assertIn("Retry-After: 7", message)
        self.assertIn("Nothing was written", message)

    def test_spn_job_error_is_reported(self):
        status = _json_response({
            "status": "error",
            "job_id": "spn2-test-job",
            "status_ext": "error:too-many-daily-captures",
            "message": "Daily capture limit reached",
        })
        with patch.dict(os.environ, self.CREDS), \
             patch.object(track_1g.requests, "post",
                          return_value=self._submit_response()), \
             patch.object(track_1g.requests, "get", return_value=status):
            with self.assertRaises(track_1g.IsdFetchError) as raised:
                track_1g.save_page_now()
        message = str(raised.exception)
        self.assertIn("spn2-test-job", message)
        self.assertIn("too-many-daily-captures", message)
        self.assertIn("Daily capture limit reached", message)
        self.assertIn("Nothing was written", message)

    def test_spn_capture_that_landed_on_a_blocked_page_is_reported(self):
        saved_at = datetime.now(timezone.utc).replace(microsecond=0)
        status = _json_response({
            "status": "success",
            "job_id": "spn2-test-job",
            "timestamp": saved_at.strftime("%Y%m%d%H%M%S"),
            "http_status": 403,
        })
        with patch.dict(os.environ, self.CREDS), \
             patch.object(track_1g.requests, "post",
                          return_value=self._submit_response()), \
             patch.object(track_1g.requests, "get", return_value=status):
            with self.assertRaises(track_1g.IsdFetchError) as raised:
                track_1g.save_page_now()
        message = str(raised.exception)
        self.assertIn("HTTP 403", message)
        self.assertIn("not usable", message)
        self.assertIn("Nothing was written", message)

    def test_pending_job_times_out_with_a_bounded_wait(self):
        pending = _json_response({"status": "pending",
                                  "job_id": "spn2-test-job"})
        with patch.dict(os.environ, self.CREDS), \
             patch.object(track_1g.requests, "post",
                          return_value=self._submit_response()), \
             patch.object(track_1g.requests, "get",
                          return_value=pending) as get, \
             patch.object(track_1g.time, "sleep"):
            with self.assertRaises(track_1g.IsdFetchError) as raised:
                track_1g.save_page_now()
        message = str(raised.exception)
        self.assertIn("did not finish", message)
        self.assertIn("180 seconds", message)
        self.assertEqual(get.call_count, track_1g.SAVE_PAGE_NOW_POLL_ATTEMPTS)

    def test_missing_credentials_is_a_setup_error(self):
        with patch.dict(os.environ, {}, clear=True), \
             patch.object(track_1g.requests, "post") as post:
            with self.assertRaises(track_1g.IsdFetchError) as raised:
                track_1g.save_page_now()
        message = str(raised.exception)
        self.assertIn("IA_ACCESS_KEY", message)
        self.assertIn("IA_SECRET_KEY", message)
        self.assertIn("archive.org/account/s3.php", message)
        post.assert_not_called()

    def test_runtime_error_header_is_reported(self):
        response = _response(200, "saved", {
            "X-Archive-Wayback-Runtime-Error": "RobotAccessControlException: "
                                                  "Blocked By Robots",
        })
        with patch.dict(os.environ, self.CREDS), \
             patch.object(track_1g.requests, "post", return_value=response):
            with self.assertRaises(track_1g.IsdFetchError) as raised:
                track_1g.save_page_now()
        self.assertIn("Blocked By Robots", str(raised.exception))

    def test_refusal_strips_html_from_the_archive_error_page(self):
        response = _response(
            520,
            "<html><head><title>Wayback Machine</title>"
            "<script>var noisy = true;</script></head>"
            "<body><h1>Service unavailable</h1></body></html>",
        )
        with patch.dict(os.environ, self.CREDS), \
             patch.object(track_1g.requests, "post", return_value=response):
            with self.assertRaises(track_1g.IsdFetchError) as raised:
                track_1g.save_page_now()
        message = str(raised.exception)
        self.assertIn("HTTP 520", message)
        self.assertIn("Wayback Machine", message)
        self.assertIn("Service unavailable", message)
        self.assertNotIn("<script", message)
        self.assertNotIn("noisy", message)

    def test_older_capture_is_refused(self):
        old = datetime.now(timezone.utc) - timedelta(days=1)
        stamp = old.strftime("%Y%m%d%H%M%S")
        success = _json_response({"status": "success",
                                  "job_id": "spn2-test-job",
                                  "timestamp": stamp})
        with patch.dict(os.environ, self.CREDS), \
             patch.object(track_1g.requests, "post",
                          return_value=self._submit_response()), \
             patch.object(track_1g.requests, "get", return_value=success):
            with self.assertRaises(track_1g.IsdFetchError) as raised:
                track_1g.save_page_now()
        self.assertIn("older capture", str(raised.exception))
        self.assertIn("today's capture is required", str(raised.exception))


class ArchiveRetryTests(unittest.TestCase):
    @staticmethod
    def _index_response():
        response = _response(200)
        response.json.return_value = [
            ["timestamp", "statuscode"],
            ["20261130170037", "200"],
        ]
        return response

    def test_cdx_retries_once_then_succeeds(self):
        responses = [track_1g.requests.ConnectionError("reset"),
                     self._index_response()]
        with patch.object(track_1g.requests, "get",
                          side_effect=responses) as get, \
             patch.object(track_1g.time, "sleep") as sleep:
            captured = track_1g.latest_archive_capture()
        self.assertEqual(captured, datetime(2026, 11, 30, 17, 0, 37,
                                            tzinfo=timezone.utc))
        self.assertEqual(get.call_count, 2)
        sleep.assert_called_once_with(track_1g.ARCHIVE_RETRY_DELAY_SECONDS)

    def test_cdx_retries_a_503(self):
        responses = [_response(503, "busy"), self._index_response()]
        with patch.object(track_1g.requests, "get",
                          side_effect=responses) as get, \
             patch.object(track_1g.time, "sleep"):
            captured = track_1g.latest_archive_capture()
        self.assertIsNotNone(captured)
        self.assertEqual(get.call_count, 2)

    def test_cdx_failure_names_the_archive(self):
        with patch.object(track_1g.requests, "get",
                          side_effect=track_1g.requests.ConnectionError(
                              "timed out")) as get, \
             patch.object(track_1g.time, "sleep") as sleep:
            with self.assertRaises(track_1g.IsdFetchError) as raised:
                track_1g.latest_archive_capture()
        message = str(raised.exception)
        self.assertIn("Internet Archive capture index", message)
        self.assertNotIn("ISD website", message)
        self.assertEqual(get.call_count, 3)
        self.assertEqual([call.args[0] for call in sleep.call_args_list],
                         [2.0, 4.0])

    def test_snapshot_retries_once_then_succeeds(self):
        captured = datetime.now(timezone.utc) - timedelta(hours=1)
        responses = [
            _response(403, "<title>Just a moment...</title>",
                      {"cf-mitigated": "challenge"}),
            _response(503, "busy"),
            _response(200, FetchFallbackTests.TABLE),
        ]
        with patch.object(track_1g, "latest_archive_capture",
                          return_value=captured), \
             patch.object(track_1g.requests, "get",
                          side_effect=responses) as get, \
             patch.object(track_1g.time, "sleep") as sleep:
            html, observed_at, source = track_1g.fetch_isd_page()
        self.assertEqual(source, "archive")
        self.assertEqual(html, FetchFallbackTests.TABLE)
        self.assertEqual(observed_at, captured)
        self.assertEqual(get.call_count, 3)
        sleep.assert_called_once_with(track_1g.ARCHIVE_RETRY_DELAY_SECONDS)

    def test_snapshot_failure_names_the_archive(self):
        captured = datetime.now(timezone.utc) - timedelta(hours=1)
        responses = [
            _response(403, "<title>Just a moment...</title>",
                      {"cf-mitigated": "challenge"}),
            track_1g.requests.ConnectionError("reset"),
            track_1g.requests.ConnectionError("reset"),
            track_1g.requests.ConnectionError("reset"),
        ]
        with patch.object(track_1g, "latest_archive_capture",
                          return_value=captured), \
             patch.object(track_1g.requests, "get",
                          side_effect=responses) as get, \
             patch.object(track_1g.time, "sleep"):
            with self.assertRaises(track_1g.IsdFetchError) as raised:
                track_1g.fetch_isd_page()
        message = str(raised.exception)
        self.assertIn("Internet Archive copy", message)
        self.assertIn("could not be fetched", message)
        self.assertEqual(get.call_count, 4)

    def test_snapshot_respects_a_429_retry_after(self):
        """A rate-limited runner gets the archive's own delay, not a 2 s retry."""
        captured = datetime.now(timezone.utc) - timedelta(hours=1)
        responses = [
            _response(403, "<title>Just a moment...</title>",
                      {"cf-mitigated": "challenge"}),
            _response(429, "slow down", {"Retry-After": "7"}),
            _response(429, "slow down", {"Retry-After": "7"}),
            _response(200, FetchFallbackTests.TABLE),
        ]
        with patch.object(track_1g, "latest_archive_capture",
                          return_value=captured), \
             patch.object(track_1g.requests, "get",
                          side_effect=responses) as get, \
             patch.object(track_1g.time, "sleep") as sleep:
            html, observed_at, source = track_1g.fetch_isd_page()
        self.assertEqual(source, "archive")
        self.assertEqual(html, FetchFallbackTests.TABLE)
        self.assertEqual(observed_at, captured)
        self.assertEqual(get.call_count, 4)
        self.assertEqual([call.args[0] for call in sleep.call_args_list],
                         [7.0, 7.0])


class MissingDayTests(unittest.TestCase):
    @staticmethod
    def _rows(last_run="2026-11-30"):
        return [
            {"run_date": "2026-11-29", "category": "1G",
             "processing_date": "2026-10-01", "lag_days": 59},
            {"run_date": last_run, "category": "1G",
             "processing_date": "2026-10-03", "lag_days": 58},
            {"run_date": "2026-12-01", "category": "1G",
             "processing_date": "2026-10-03", "lag_days": 59,
             "carried_forward": True},
        ]

    def test_one_carried_day_is_not_the_alert_threshold(self):
        self.assertEqual(
            track_1g.missing_days_since_verified(
                self._rows(), today=date(2026, 12, 1)),
            1,
        )

    def test_two_days_without_a_verified_row_cross_the_threshold(self):
        self.assertEqual(
            track_1g.missing_days_since_verified(
                self._rows(), today=date(2026, 12, 2)),
            2,
        )

    def test_carried_rows_never_reset_the_streak(self):
        rows = self._rows()
        rows.append({"run_date": "2026-12-02", "category": "1G",
                     "processing_date": "2026-10-03", "lag_days": 60,
                     "carried_forward": True})
        self.assertEqual(
            track_1g.missing_days_since_verified(rows, today=date(2026, 12, 2)),
            2,
        )

    def test_no_verified_row_is_unknown_not_zero(self):
        rows = [{"run_date": "2026-12-01", "category": "1G",
                 "processing_date": "2026-10-03", "lag_days": 59,
                 "carried_forward": True}]
        self.assertIsNone(
            track_1g.missing_days_since_verified(rows, today=date(2026, 12, 1))
        )

    def test_other_categories_and_bad_dates_do_not_reset_the_1g_streak(self):
        rows = [
            {"run_date": "2026-11-30", "category": "1G",
             "processing_date": "2026-10-03"},
            {"run_date": "2026-12-02", "category": "4",
             "processing_date": "2026-10-01"},
            {"run_date": "2026-12-02", "category": "1G",
             "processing_date": "not-a-date"},
        ]
        self.assertEqual(
            track_1g.missing_days_since_verified(rows, today=date(2026, 12, 2)),
            2,
        )


class MainStaleSourceTests(unittest.TestCase):
    @staticmethod
    def _frozen_now(moment):
        class FrozenDateTime(datetime):
            @classmethod
            def now(cls, tz=None):
                return moment.astimezone(tz) if tz else moment
        return FrozenDateTime

    def _run_final_archive_attempt(self, last_verified, now, args=(), final=True):
        rows = [{
            "run_date": last_verified, "category": "1G",
            "processing_date": "2026-10-03", "lag_days": 58,
        }]
        captured = datetime(2026, 11, 30, 17, 0, tzinfo=timezone.utc)
        with patch.object(track_1g, "fetch_isd_page",
                          return_value=("<html></html>", captured, "archive")), \
             patch.object(track_1g, "_archive_source_html",
                          return_value="source-artifacts/stamp-1g/test.html"), \
             patch.object(track_1g, "find_all_stamp_dates",
                          return_value={"1G": date(2026, 10, 3)}), \
             patch.object(track_1g, "append_tracking_rows", return_value=0), \
             patch.object(track_1g, "append_carried_forward_row", return_value=1), \
             patch.object(track_1g, "load_history", return_value=rows), \
             patch.object(track_1g, "is_final_attempt", return_value=final), \
             patch.object(track_1g, "datetime", self._frozen_now(now)), \
             patch("sys.stdout"), patch("sys.stderr"):
            return track_1g.main(list(args))

    def test_one_carried_day_does_not_fail_the_final_run(self):
        with tempfile.TemporaryDirectory() as tmp:
            outcome_file = os.path.join(tmp, "track-1g-skip-reason.txt")
            self._run_final_archive_attempt(
                "2026-11-30",
                datetime(2026, 12, 1, 18, 10, tzinfo=timezone.utc),
                args=["--outcome-file", outcome_file],
            )
            reason = Path(outcome_file).read_text(encoding="utf-8")
        self.assertIn("no observation for 2026-12-01", reason)

    def test_two_missing_days_still_skip_the_final_run(self):
        # The monitor owns the day-level alert; an upstream block never turns
        # the run red, however long it lasts. The ledger must still see it as
        # skipped, not as a successful read.
        with tempfile.TemporaryDirectory() as tmp:
            outcome_file = os.path.join(tmp, "track-1g-skip-reason.txt")
            self._run_final_archive_attempt(
                "2026-11-30",
                datetime(2026, 12, 2, 18, 10, tzinfo=timezone.utc),
                args=["--outcome-file", outcome_file],
            )
            reason = Path(outcome_file).read_text(encoding="utf-8")
        self.assertIn("2 consecutive day(s)", reason)

    def test_a_morning_carried_run_also_records_skip(self):
        # The 01:44 attempt can write a carried row while the source is
        # blocked. It must not be recorded as success just because it ran
        # before the final attempt.
        with tempfile.TemporaryDirectory() as tmp:
            outcome_file = os.path.join(tmp, "track-1g-skip-reason.txt")
            self._run_final_archive_attempt(
                "2026-11-30",
                datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc),
                args=["--outcome-file", outcome_file],
                final=False,
            )
            reason = Path(outcome_file).read_text(encoding="utf-8")
        self.assertIn("no observation for 2026-12-01", reason)

    def test_a_morning_fetch_block_also_records_skip(self):
        rows = [{
            "run_date": "2026-11-30", "category": "1G",
            "processing_date": "2026-10-03", "lag_days": 58,
        }]
        with tempfile.TemporaryDirectory() as tmp:
            outcome_file = os.path.join(tmp, "track-1g-skip-reason.txt")
            with patch.object(
                    track_1g, "fetch_isd_page",
                    side_effect=track_1g.IsdFetchError(
                        "the live page answered HTTP 403 Cloudflare "
                        "challenge")), \
                 patch.object(track_1g, "append_carried_forward_row",
                              return_value=0), \
                 patch.object(track_1g, "load_history", return_value=rows), \
                 patch.object(track_1g, "is_final_attempt", return_value=False), \
                 patch.object(track_1g, "datetime", self._frozen_now(
                     datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc))), \
                 patch("sys.stdout"), patch("sys.stderr"):
                track_1g.main(["--outcome-file", outcome_file])
            reason = Path(outcome_file).read_text(encoding="utf-8")
        self.assertIn("Cloudflare challenge", reason)

    @staticmethod
    def _spn_blocked_rows():
        return [{
            "run_date": "2026-11-30", "category": "1G",
            "processing_date": "2026-10-03", "lag_days": 58,
        }]

    def test_save_page_now_refusal_skips_the_first_missing_day(self):
        # An unavailable upstream is a skipped attempt with a warning, not a
        # red run. The workflow must still see it as skipped (so it never
        # counts as a successful read), not as a successful observation.
        with tempfile.TemporaryDirectory() as tmp:
            outcome_file = os.path.join(tmp, "track-1g-skip-reason.txt")
            with patch.object(
                    track_1g, "fetch_isd_page",
                    side_effect=track_1g.IsdFetchError(
                        "the live page answered HTTP 403 Cloudflare "
                        "challenge; Save Page Now is not configured")), \
                 patch.object(track_1g, "append_carried_forward_row",
                              return_value=1) as carried, \
                 patch.object(track_1g, "find_all_stamp_dates") as parse, \
                 patch.object(track_1g, "load_history",
                              return_value=self._spn_blocked_rows()), \
                 patch.object(track_1g, "is_final_attempt", return_value=True), \
                 patch.object(track_1g, "datetime",
                              self._frozen_now(datetime(
                                  2026, 12, 1, 18, 10,
                                  tzinfo=timezone.utc))), \
                 patch("sys.stdout"), patch("sys.stderr"):
                track_1g.main(["--outcome-file", outcome_file])
            reason = Path(outcome_file).read_text(encoding="utf-8")
        self.assertIn("Cloudflare challenge", reason)
        carried.assert_called_once_with()
        parse.assert_not_called()

    def test_save_page_now_refusal_still_skips_on_the_second_missing_day(self):
        # The monitor, not this run, carries the alert for a lost day. A
        # persistent upstream block stays a skipped attempt so red keeps
        # meaning a defect in the tracker itself.
        with tempfile.TemporaryDirectory() as tmp:
            outcome_file = os.path.join(tmp, "track-1g-skip-reason.txt")
            with patch.object(
                    track_1g, "fetch_isd_page",
                    side_effect=track_1g.IsdFetchError(
                        "the Internet Archive refused Save Page Now with HTTP "
                        "429")), \
                 patch.object(track_1g, "append_carried_forward_row",
                              return_value=1), \
                 patch.object(track_1g, "load_history",
                              return_value=self._spn_blocked_rows()), \
                 patch.object(track_1g, "is_final_attempt", return_value=True), \
                 patch.object(track_1g, "datetime",
                              self._frozen_now(datetime(
                                  2026, 12, 2, 18, 10,
                                  tzinfo=timezone.utc))), \
                 patch("sys.stdout"), patch("sys.stderr"):
                track_1g.main(["--outcome-file", outcome_file])
            reason = Path(outcome_file).read_text(encoding="utf-8")
        self.assertIn("Save Page Now", reason)


class FinalAttemptTests(unittest.TestCase):
    def test_a_morning_run_only_skips(self):
        self.assertFalse(track_1g.is_final_attempt(
            datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)))

    def test_a_late_delivered_slot_still_reports_a_lost_day(self):
        # GitHub can hand a 02:17 slot over at 23:00; by then the evening
        # capture has passed, so the final-attempt checks still apply.
        self.assertTrue(track_1g.is_final_attempt(
            datetime(2026, 12, 1, 23, 0, tzinfo=timezone.utc)))

    def test_the_evening_boundary_is_1800_utc(self):
        self.assertFalse(track_1g.is_final_attempt(
            datetime(2026, 12, 1, 17, 59, tzinfo=timezone.utc)))
        self.assertTrue(track_1g.is_final_attempt(
            datetime(2026, 12, 1, 18, 0, tzinfo=timezone.utc)))


if __name__ == "__main__":
    unittest.main()


class ManualTableTests(unittest.TestCase):
    def test_manual_table_records_every_category_with_one_run_time(self):
        with patch.object(track_1g, "load_history", return_value=[]), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.record_manual_table(
                {"1G": "2026-10-02", "1, 1H": "2026-10-04",
                 "2, 2A, 1A": "2026-09-30"},
                operator="Parth",
                note="read in a headed browser",
                source_url="https://www.irishimmigration.ie/processing-times/",
                today=date(2026, 12, 4),
                observed_at=datetime(2026, 12, 4, 18, 0, 5))

        self.assertEqual(added, 3)
        saved = save.call_args.args[0]
        self.assertEqual([r["category"] for r in saved],
                         ["1G", "1, 1H", "2, 2A, 1A"])
        self.assertEqual({r["run_time"] for r in saved}, {"18:00:05"})
        self.assertTrue(all(r["manual"] for r in saved))
        self.assertEqual({r["operator"] for r in saved}, {"Parth"})
        self.assertEqual({r["source_url"] for r in saved},
                         {"https://www.irishimmigration.ie/processing-times/"})
        self.assertEqual(
            [r["lag_days"] for r in saved], [63, 61, 65])
        self.assertTrue(all("carried_forward" not in r for r in saved))

    def test_manual_table_writes_nothing_when_one_category_was_really_read(self):
        existing = [{"run_date": "2026-12-04", "category": "1G",
                     "run_time": "08:00:00", "processing_date": "2026-10-02",
                     "lag_days": 63, "lag_weeks": 9.0}]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            with self.assertRaisesRegex(ValueError, "will not overwrite"):
                track_1g.record_manual_table(
                    {"1G": "2026-10-02", "4": "2026-10-13"},
                    today=date(2026, 12, 4),
                    observed_at=datetime(2026, 12, 4, 18, 0))

        save.assert_not_called()

    def test_manual_table_replaces_an_estimate_and_drops_its_metadata(self):
        existing = [{"run_date": "2026-12-04", "category": "1G",
                     "run_time": "08:00:00", "processing_date": "2026-10-02",
                     "lag_days": 63, "lag_weeks": 9.0,
                     "carried_forward": True,
                     "estimate_from": "2026-11-30"}]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            track_1g.record_manual_table(
                {"1G": "2026-10-02"}, operator="Parth",
                note="browser read", today=date(2026, 12, 4),
                observed_at=datetime(2026, 12, 4, 18, 0))

        row = save.call_args.args[0][0]
        self.assertNotIn("carried_forward", row)
        self.assertNotIn("estimate", row)
        self.assertNotIn("estimate_from", row)
        self.assertEqual(row["note"], "browser read")

    def test_manual_table_spec_keeps_categories_that_contain_a_comma(self):
        entries = track_1g._manual_table_entries(
            "1G=2026-10-02;1, 1H=2026-10-04;2, 2A, 1A=2026-09-30")

        self.assertEqual(entries, {"1G": "2026-10-02", "1, 1H": "2026-10-04",
                                   "2, 2A, 1A": "2026-09-30"})

    def test_manual_table_spec_rejects_a_pair_without_a_date(self):
        with self.assertRaisesRegex(ValueError, "must look like"):
            track_1g._manual_table_entries("1G 2026-10-02")

    def test_manual_table_rejects_a_date_older_than_the_verified_one(self):
        existing = [{"run_date": "2026-11-30", "category": "1G",
                     "processing_date": "2026-10-05", "lag_days": 56,
                     "lag_weeks": 8.0}]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            with self.assertRaisesRegex(ValueError, "older than the newest verified"):
                track_1g.record_manual_table(
                    {"1G": "2026-10-01"}, today=date(2026, 12, 4),
                    observed_at=datetime(2026, 12, 4, 18, 0))

        save.assert_not_called()


class EstimateMetadataTests(unittest.TestCase):
    def test_a_real_read_clears_the_estimate_metadata(self):
        rows = [{"run_date": "2026-12-01", "category": "1G",
                 "run_time": "08:00:00", "processing_date": "2026-10-02",
                 "lag_days": 60, "lag_weeks": 8.57,
                 "carried_forward": True,
                 "estimate_from": "2026-11-30"}]
        with patch.object(track_1g, "load_history", return_value=rows), \
             patch.object(track_1g, "save_history") as save:
            track_1g.append_tracking_rows(
                {"1G": date(2026, 10, 2)}, date(2026, 12, 1),
                observed_at=datetime(2026, 12, 1, 12, 0))

        row = save.call_args.args[0]
        self.assertNotIn("carried_forward", row)
        self.assertNotIn("estimate", row)
        self.assertNotIn("estimate_from", row)
        self.assertNotIn("note", row)

    def test_labelling_leaves_a_verified_row_alone(self):
        rows = [
            {"run_date": "2026-11-30", "category": "1G", "run_time": "08:00:00",
             "processing_date": "2026-10-02", "lag_days": 59, "lag_weeks": 8.43},
            {"run_date": "2026-12-01", "category": "1G", "run_time": "08:00:00",
             "processing_date": "2026-10-02", "lag_days": 60, "lag_weeks": 8.57,
             "carried_forward": True},
            {"run_date": "2026-12-02", "category": "1G", "run_time": "09:10:00",
             "processing_date": "2026-10-02", "lag_days": 61, "lag_weeks": 8.71},
        ]
        with patch.object(track_1g, "load_history", return_value=rows), \
             patch.object(track_1g, "save_history") as save:
            track_1g.append_carried_forward_row(today=date(2026, 12, 3))

        saved = save.call_args.args[0]
        real = next(r for r in saved if r["run_date"] == "2026-12-02")
        self.assertEqual(real["run_time"], "09:10:00")
        self.assertNotIn("carried_forward", real)
        self.assertNotIn("estimate_from", real)
        placeholder = next(r for r in saved if r["run_date"] == "2026-12-01")
        self.assertTrue(placeholder["carried_forward"])
        self.assertEqual(placeholder["estimate_from"], "2026-11-30")

    def test_labelling_is_per_category_and_skips_days_before_the_first_read(self):
        rows = [
            {"run_date": "2026-12-02", "category": "4", "run_time": "10:00:00",
             "processing_date": "2026-10-01", "lag_days": 62, "lag_weeks": 8.86,
             "carried_forward": True},
            {"run_date": "2026-12-02", "category": "4", "run_time": "09:00:00",
             "processing_date": "2026-10-01", "lag_days": 62, "lag_weeks": 8.86},
            {"run_date": "2026-11-29", "category": "4", "run_time": "09:00:00",
             "processing_date": "2026-10-01", "lag_days": 59, "lag_weeks": 8.43},
            {"run_date": "2026-11-28", "category": "4", "run_time": "08:00:00",
             "processing_date": "2026-10-01", "lag_days": 58, "lag_weeks": 8.29,
             "carried_forward": True},
            {"run_date": "2026-12-01", "category": "1G", "run_time": "08:00:00",
             "processing_date": "2026-10-02", "lag_days": 60, "lag_weeks": 8.57},
            {"run_date": "2026-12-02", "category": "1G", "run_time": "08:00:00",
             "processing_date": "2026-10-02", "lag_days": 61, "lag_weeks": 8.71,
             "carried_forward": True},
            {"run_date": "2026-12-03", "category": "1G", "run_time": "08:00:00",
             "processing_date": "2026-10-02", "lag_days": 62, "lag_weeks": 8.86,
             "carried_forward": True},
        ]
        with patch.object(track_1g, "load_history", return_value=rows), \
             patch.object(track_1g, "save_history") as save:
            track_1g.append_carried_forward_row(today=date(2026, 12, 4))

        saved = save.call_args.args[0]
        by_key = {(r["run_date"], r["category"]): r for r in saved}
        # No verified read before 28 November for category 4: leave it alone.
        self.assertNotIn("estimate_from", by_key[("2026-11-28", "4")])
        # Each category follows its own newest read, not a global one.
        self.assertEqual(by_key[("2026-12-02", "1G")]["estimate_from"],
                         "2026-12-01")
        self.assertEqual(by_key[("2026-12-03", "1G")]["estimate_from"],
                         "2026-12-01")
        self.assertEqual(by_key[("2026-12-04", "4")]["estimate_from"],
                         "2026-12-02")
        self.assertEqual(by_key[("2026-12-04", "1G")]["estimate_from"],
                         "2026-12-01")
        # Verified rows keep their own timestamps.
        self.assertEqual(by_key[("2026-12-02", "4")]["run_time"], "09:00:00")
        self.assertNotIn("estimate_from", by_key[("2026-12-02", "4")])
        # A same-day carried duplicate cannot borrow that day's own read.
        duplicate = next(
            r for r in saved
            if r["run_date"] == "2026-12-02" and r["category"] == "4"
            and r.get("carried_forward")
        )
        self.assertEqual(duplicate["run_time"], "10:00:00")
        self.assertNotIn("estimate_from", duplicate)
