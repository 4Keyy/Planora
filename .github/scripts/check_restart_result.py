"""Require the selected test to run once and pass before advancing the broker drill."""
import sys
import xml.etree.ElementTree as ET
from pathlib import Path


PREFIX = "Planora.UnitTests.BuildingBlocks.Messaging.RabbitMqLiveTests."
PHASES = {
    "seed": "RestartSeed_LeavesConfirmedPoisonInQuarantine",
    "verify": "RestartVerify_QuarantineRetainsOriginalPersistentMessage",
}
NS = {"t": "http://microsoft.com/schemas/VisualStudio/TeamTest/2010"}


def verify(data, phase):
    run = ET.fromstring(data)
    if run.tag != "{" + NS["t"] + "}TestRun":
        raise ValueError("unexpected report type")
    results, = run.findall("t:Results", NS)
    result, = results
    if result.tag != "{" + NS["t"] + "}UnitTestResult":
        raise ValueError("unexpected restart result type")
    summary, = run.findall("t:ResultSummary", NS)
    counts, = summary.findall("t:Counters", NS)
    # A runner error or a second result must not disappear behind a passing unit-test counter.
    if (any(info.get("outcome") in {"Error", "Failed", "Aborted", "Timeout"}
            for info in summary.findall("t:RunInfos/t:RunInfo", NS))
            or any("".join(error.itertext()).strip() for error in run.findall(".//t:ErrorInfo", NS))):
        raise ValueError("restart run reported an error")
    if (result.get("testName") != PREFIX + PHASES[phase] or result.get("outcome") != "Passed"
            or summary.get("outcome") != "Completed"
            or any(counts.get(k) != "1" for k in ("total", "executed", "passed"))
            or any(counts.get(k) != "0" for k in ("failed", "notExecuted", "error", "aborted"))
            or any(counts.get(k, "0") != "0" for k in (
                "timeout", "inconclusive", "passedButRunAborted", "notRunnable", "disconnected",
                "warning", "completed", "inProgress", "pending"))):
        raise ValueError("expected exactly one successful phase test")


if __name__ == "__main__":
    try:
        verify(Path(sys.argv[1]).read_bytes(), sys.argv[2])
    except (OSError, ValueError, ET.ParseError, KeyError, IndexError):
        sys.exit("::error::Missing or inconsistent RabbitMQ restart result")
