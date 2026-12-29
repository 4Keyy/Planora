"""Exercise the RabbitMQ restart gate without a broker."""
import unittest
import xml.etree.ElementTree as ET

from check_restart_result import NS, PHASES, PREFIX, verify


def report(phase):
    return f"""<TestRun xmlns="{NS['t']}">
    <Results><UnitTestResult testName="{PREFIX}{PHASES[phase]}" outcome="Passed"/></Results>
    <ResultSummary outcome="Completed"><Counters total="1" executed="1" passed="1"
        notExecuted="0" failed="0" error="0" aborted="0"/></ResultSummary>
    </TestRun>"""


class RestartResultTests(unittest.TestCase):
    def test_requires_the_matching_phase(self):
        for phase in PHASES:
            verify(report(phase), phase)
            with self.assertRaises(ValueError):
                verify(report(phase), "seed" if phase == "verify" else "verify")

    def test_rejects_extra_results_and_run_errors_despite_passing_counters(self):
        for phase in PHASES:
            data = report(phase)
            for broken in (
                data.replace("</Results>", "</Results><Results/>"),
                data.replace("</Results>", '<TestResultAggregation outcome="Failed"/></Results>'),
                data.replace("</ResultSummary>", '<RunInfos><RunInfo outcome="Error"/></RunInfos></ResultSummary>'),
                data.replace("</ResultSummary>", "<Output><ErrorInfo><Message>error</Message></ErrorInfo></Output></ResultSummary>"),
            ):
                with self.subTest(phase=phase, report=broken), self.assertRaises(ValueError):
                    verify(broken, phase)

    def test_conflicting_outcome_counters_cannot_confirm_a_restart(self):
        for key in ("timeout", "inconclusive", "passedButRunAborted", "notRunnable",
                    "disconnected", "warning", "completed", "inProgress", "pending"):
            data = report("verify").replace("<Counters ", f'<Counters {key}="1" ')
            with self.subTest(key=key), self.assertRaises(ValueError):
                verify(data, "verify")

    def test_missing_skipped_or_inconsistent_results_are_fatal(self):
        data = report("seed")
        for broken in (data.replace("Passed", "NotExecuted"), data.replace("Completed", "Failed"),
                       data.replace('executed="1"', 'executed="0"'),
                       data.replace('notExecuted="0"', 'notExecuted="1"'),
                       data.replace('total="1"', 'total="2"'), data.replace("Counters", "Missing"),
                       data.replace("<Results>", "<Results><UnitTestResult/>"),
                       data.replace("UnitTestResult", "Missing"), "<bad>", ""):
            with self.subTest(data=broken), self.assertRaises((ValueError, ET.ParseError)):
                verify(broken, "seed")


if __name__ == "__main__":
    unittest.main()
