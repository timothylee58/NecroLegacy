"""Explanations must attach to the findings they describe, and model findings must add something true."""

import re
from typing import Any

from app.agents.nodes import rot_detector
from app.services.sanitizer import safe_label
from tests.pipeline_helpers import StubRouter, make_deps, run
from tests.property.test_rot_detector import _ml_for, build

ML_ID = "ml:C:statistical_outlier"
ORPHAN_ID = "orphan_foreign_key:C:pid"


def _detect(answer, n: int = 12):
    schema, dataset = build(
        n, orphan=True, negative_stock=False, negative_balance=False, overflow=False, duplicate=False
    )
    router = StubRouter(answer)
    deps = make_deps(router=router)
    result = run(rot_detector.run({"schema": schema, "dataset": dataset, "ml": _ml_for(dataset)}, deps)).payload
    return result, dataset, router


def _by_id(result):
    return {a.id: a for a in result.anomalies}


def _references(user: str) -> list[str]:
    return re.findall(r"label=(?:outlier|orphan)\.(a\d+)", user)


def test_explanations_attach_through_the_references_in_the_prompt():
    def answer(req: Any) -> dict[str, Any]:
        refs = sorted(set(_references(req.user)))
        return {"explanations": [{"anomaly_id": r, "root_cause": f"explained {r}"} for r in refs], "findings": []}

    result, _, router = _detect(answer)
    anomalies = _by_id(result)
    assert anomalies[ML_ID].root_cause.startswith("explained a") and anomalies[ML_ID].llm_provider == "primary"
    assert anomalies[ORPHAN_ID].root_cause.startswith("explained a") and anomalies[ORPHAN_ID].llm_provider == "primary"
    # The prompt carries references, not ids: ':' is turned into '_' in labels, which is what broke the lookup.
    user = router.requests[0].user
    assert "ml_C" not in user and "orphan_foreign_key_C" not in user and len(set(_references(user))) == 2


def test_explanations_attach_when_the_model_echoes_the_id_in_any_form():
    def answer(req: Any) -> dict[str, Any]:
        return {
            "explanations": [
                {"anomaly_id": ML_ID, "root_cause": "raw id"},
                {"anomaly_id": safe_label(ORPHAN_ID), "root_cause": "label form"},
            ],
            "findings": [],
        }

    result, _, _ = _detect(answer)
    anomalies = _by_id(result)
    assert anomalies[ML_ID].root_cause == "raw id"
    assert anomalies[ORPHAN_ID].root_cause == "label form"


def test_an_unknown_reference_attaches_nothing_and_does_not_fail():
    def answer(req: Any) -> dict[str, Any]:
        return {"explanations": [{"anomaly_id": "zz9", "root_cause": "invented"}], "findings": []}

    result, _, _ = _detect(answer)
    assert result.semantic_checks == "completed"
    assert all(a.root_cause != "invented" and a.llm_provider is None for a in result.anomalies)


def _finding(rows: list[int], field: str | None, root_cause: str) -> dict[str, Any]:
    return {
        "entity": "C",
        "field": field,
        "affected_rows": rows,
        "severity": "medium",
        "confidence": 0.7,
        "root_cause": root_cause,
    }


def test_findings_that_repeat_an_existing_anomaly_are_dropped_and_new_ones_kept():
    # _ml_for flags rows 2 and 3 on C.qty, and build() plants an orphan on C.pid in row 2.
    def answer(req: Any) -> dict[str, Any]:
        return {
            "explanations": [],
            "findings": [
                _finding([2, 3], "qty", "quantities look inflated"),  # same rows, same field as the ML outlier
                _finding([2], "pid", "parent missing"),  # same row, same field as the orphan key
                _finding([7], "qty", "quantity far above its neighbours"),  # a row nothing flagged
                _finding([7], "qty", "quantity far above its neighbours, again"),  # repeats the kept one
            ],
        }

    result, _, _ = _detect(answer)
    kept = [a for a in result.anomalies if a.name == "semantic_corruption"]
    assert [(a.field, a.affected_rows) for a in kept] == [("qty", [7])]


def test_a_finding_naming_a_value_its_rows_do_not_hold_is_dropped():
    # The wrong output seen live: rows said to reference account A09990 actually held other accounts.
    def answer(req: Any) -> dict[str, Any]:
        return {
            "explanations": [],
            "findings": [
                _finding([5, 6], "pid", "rows 5 and 6 reference parent P999"),  # P999 is not in rows 5 and 6
                _finding([5, 6], "pid", "rows 5 and 6 reference parents P003 and P004"),  # both are held by those rows
                _finding([8], "bal", "balance much higher than its neighbours"),  # names no identifier
            ],
        }

    result, dataset, _ = _detect(answer)
    kept = [a for a in result.anomalies if a.name == "semantic_corruption"]
    assert sorted(a.root_cause for a in kept) == [
        "balance much higher than its neighbours",
        "rows 5 and 6 reference parents P003 and P004",
    ]
    assert {dataset["C"].rows[r - 2][1] for r in (5, 6)} == {"P003", "P004"}
