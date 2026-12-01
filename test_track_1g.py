"""Unit tests for track_1g.py - ISD Stamp 1G parsing + JSON history logic."""

import json
import unittest
from datetime import date, datetime, timedelta, timezone
from unittest.mock import Mock, patch

import track_1g


def _response(status, body="", headers=None):
    """Stand-in for requests.Response with the fields the fetcher reads."""
    response = Mock()
    response.status_code = status
    response.text = body
    response.headers = headers or {}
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
        self.assertEqual(added, 1)
        row = save.call_args.args[0][-1]
        self.assertEqual(row["run_date"], "2026-12-01")
        self.assertEqual(row["processing_date"], "2026-10-01")
        self.assertEqual(row["lag_days"], 61)
        self.assertTrue(row["carried_forward"])

    def test_carried_forward_row_prefers_the_current_read(self):
        # History's 30 Nov row was written by the morning run; the archive
        # capture from that evening is newer, so the carried row must use it.
        existing = [{"run_date": "2026-11-30", "category": "1G",
                     "processing_date": "2026-09-29", "lag_days": 62,
                     "lag_weeks": 8.86}]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_carried_forward_row(
                {"1G": date(2026, 10, 2)}, today=date(2026, 12, 1),
                observed_at=datetime(2026, 12, 1, 11, 0))
        self.assertEqual(added, 1)
        row = save.call_args.args[0][-1]
        self.assertEqual(row["processing_date"], "2026-10-02")
        self.assertEqual(row["lag_days"], 60)

    def test_carried_forward_row_refreshes_a_stale_placeholder(self):
        existing = [{"run_date": "2026-12-01", "category": "1G",
                     "processing_date": "2026-09-29", "lag_days": 63,
                     "lag_weeks": 9.0, "carried_forward": True}]
        with patch.object(track_1g, "load_history", return_value=list(existing)), \
             patch.object(track_1g, "save_history") as save:
            added = track_1g.append_carried_forward_row(
                {"1G": date(2026, 10, 2)}, today=date(2026, 12, 1),
                observed_at=datetime(2026, 12, 1, 12, 0))
        self.assertEqual(added, 1)
        row = save.call_args.args[0][-1]
        self.assertEqual(row["processing_date"], "2026-10-02")
        self.assertEqual(row["lag_days"], 60)
        self.assertTrue(row["carried_forward"])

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
        before = date.today()
        with patch.object(track_1g.requests, "get",
                          return_value=_response(200, self.TABLE)) as get:
            html, observed_at, source = track_1g.fetch_isd_page()
        after = date.today()
        self.assertEqual(source, "live")
        self.assertEqual(html, self.TABLE)
        # A run that crosses local midnight legitimately observes either day.
        self.assertIn(observed_at.date(), {before, after})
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

    def test_stale_capture_is_refused(self):
        captured = datetime.now(timezone.utc) - timedelta(hours=40)
        with patch.object(track_1g, "latest_archive_capture",
                          return_value=captured), \
             patch.object(track_1g.requests, "get",
                          return_value=_response(
                              403, "<title>Just a moment...</title>",
                              {"cf-mitigated": "challenge"})) as get:
            with self.assertRaises(track_1g.IsdFetchError) as raised:
                track_1g.fetch_isd_page()
        self.assertIn("40.0 h old", str(raised.exception))
        self.assertIn("Nothing was written", str(raised.exception))
        self.assertEqual(get.call_count, 1)  # the stale copy is never fetched

    def test_missing_capture_is_reported(self):
        with patch.object(track_1g, "latest_archive_capture",
                          return_value=None), \
             patch.object(track_1g.requests, "get",
                          return_value=_response(
                              403, "<title>Just a moment...</title>",
                              {"cf-mitigated": "challenge"})):
            with self.assertRaises(track_1g.IsdFetchError) as raised:
                track_1g.fetch_isd_page()
        self.assertIn("has no capture", str(raised.exception))
        self.assertIn("page manually", str(raised.exception))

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


class FinalAttemptTests(unittest.TestCase):
    def test_a_morning_run_only_skips(self):
        self.assertFalse(track_1g.is_final_attempt(
            datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)))

    def test_a_late_delivered_slot_still_reports_a_lost_day(self):
        # GitHub can hand a 02:17 slot over at 23:00; by then the evening
        # capture has passed, so "already recorded" means the day is lost.
        self.assertTrue(track_1g.is_final_attempt(
            datetime(2026, 12, 1, 23, 0, tzinfo=timezone.utc)))

    def test_the_evening_boundary_is_1800_utc(self):
        self.assertFalse(track_1g.is_final_attempt(
            datetime(2026, 12, 1, 17, 59, tzinfo=timezone.utc)))
        self.assertTrue(track_1g.is_final_attempt(
            datetime(2026, 12, 1, 18, 0, tzinfo=timezone.utc)))


if __name__ == "__main__":
    unittest.main()
