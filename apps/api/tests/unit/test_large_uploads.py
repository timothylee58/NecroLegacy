"""A file under the 5 MB limit can hold 300,000 rows. These tests pin the row budgets that keep that inside the
instance's memory: embeddings are float32 and chunked, scoring and the search index sample past ~20,000 rows, and
flagged rows always survive the sampling."""

import asyncio
import json
import subprocess
import sys
import textwrap
import time

import numpy as np

from app.agents.graph import run_pipeline
from app.agents.state import RawInput
from app.services.embeddings import DIM, EMBED_CHUNK, HashEmbeddingProvider
from app.services.ml import MlEntity, score_entities
from app.services.sampling import MAX_ROWS, MIN_ENTITY_ROWS, pick_rows, row_budgets
from app.services.vector_store import VectorStore, build_records
from tests.ml_helpers import far_deadline, make_entity
from tests.pipeline_helpers import make_deps
from tests.property.test_vector_store import MemoryBackend


def test_row_budgets_leave_small_files_and_small_entities_alone():
    assert row_budgets({"a": 5_000, "b": 15_000}) == {"a": 5_000, "b": 15_000}
    big = row_budgets({"fact": 280_000, "lookup": 40, "mid": 900})
    assert big["lookup"] == 40 and big["mid"] == 900
    assert MIN_ENTITY_ROWS <= big["fact"] < 280_000
    assert big["fact"] <= MAX_ROWS


def test_pick_rows_keeps_priority_rows_samples_evenly_and_is_deterministic():
    flagged = [250_000, 3, 99_999]
    chosen = pick_rows(300_000, 1_000, flagged)
    assert chosen.size == 1_000 and list(chosen) == sorted(chosen)
    assert {3, 99_999, 250_000} <= set(chosen.tolist())
    healthy = np.array([i for i in chosen.tolist() if i not in flagged])
    assert np.diff(healthy).max() < 2 * 300_000 / 1_000  # an even stride, not a clump
    assert list(pick_rows(300_000, 1_000, flagged)) == list(chosen)
    assert list(pick_rows(10, 50)) == list(range(10))


def test_hash_embeddings_are_float32_and_do_not_depend_on_chunking():
    provider = HashEmbeddingProvider()
    texts = [f"t | id={i}; qty={i * 7 % 101}; name=item {i % 13}" for i in range(EMBED_CHUNK + 700)]
    whole = provider.embed(texts, deadline=far_deadline())
    assert whole.dtype == np.float32 and whole.shape == (len(texts), DIM)
    # Rows on both sides of a chunk boundary equal the same rows embedded on their own.
    probe = [EMBED_CHUNK - 1, EMBED_CHUNK, EMBED_CHUNK + 1]
    alone = provider.embed([texts[i] for i in probe], deadline=far_deadline())
    assert np.array_equal(whole[probe], alone)
    assert np.allclose(np.linalg.norm(whole, axis=1), 1.0, atol=1e-5)


def test_a_big_entity_is_sampled_but_every_outlier_is_still_found():
    n = 3 * MAX_ROWS
    entity = make_entity("fact", n=n, outlier=True)
    outcome = score_entities([entity], HashEmbeddingProvider(), far_deadline())
    assert outcome.skipped == []
    # The planted outlier is the last row; it is flagged, kept in the sample and reported.
    flagged_rows = {r for a in outcome.anomalies for r in a.affected_rows}
    assert n in flagged_rows
    assert 0 < len(outcome.points) <= 5_000
    assert any(p.row_number == n and p.flagged for p in outcome.points)
    # No whole-entity matrix is handed on: indexing embeds only the rows it keeps.
    assert "fact" not in outcome.embeddings
    assert outcome.coordinate_source == "embedding"


def test_a_small_entity_beside_a_big_one_keeps_its_embeddings():
    outcome = score_entities(
        [make_entity("fact", n=3 * MAX_ROWS), make_entity("lookup", n=60, seed=3)],
        HashEmbeddingProvider(),
        far_deadline(),
    )
    assert "lookup" in outcome.embeddings and outcome.embeddings["lookup"].shape == (60, DIM)
    assert {p.entity for p in outcome.points} == {"fact", "lookup"}


def _entity(name: str, n: int) -> MlEntity:
    rows = tuple((f"K{i}", str(i % 9)) for i in range(n))
    return MlEntity(name, (("key", "string"), ("qty", "integer")), rows, tuple(range(1, n + 1)))


def test_the_search_index_is_capped_but_flagged_rows_and_small_entities_are_always_in():
    flags = {("fact", 77_777): ["negative_stock"], ("fact", 4): ["orphan_foreign_key"]}
    records = build_records([_entity("fact", 100_000), _entity("lookup", 40)], flags)
    assert len(records) < 22_000
    kept = {(r.entity, r.row_number) for r in records}
    assert {("fact", 77_777), ("fact", 4)} <= kept
    assert sum(r.entity == "lookup" for r in records) == 40
    # `position` is the row's place in its entity, which is what reused embeddings are looked up by.
    assert all(r.position == r.row_number - 1 for r in records)
    assert len(build_records([_entity("fact", 5_000)], flags)) == 5_000


def test_a_big_upload_runs_end_to_end_and_reports_that_search_covers_a_sample():
    n = 30_000
    lines = ["id,qty,price"] + [f"{100000 + i},{i % 90 + 1},{i % 9 + 1}.50" for i in range(n)]
    lines[10] = "100009,-48,2.50"  # a planted negative quantity
    deps = make_deps(store=VectorStore(MemoryBackend()))
    raw = RawInput(data=("\n".join(lines) + "\n").encode(), filename="big.csv")
    started = time.monotonic()
    asyncio.run(run_pipeline(session_id="s", input_kind="text", raw=raw, deps=deps, index_key="k"))  # type: ignore[arg-type]
    events = deps.bus.events()
    assert events[-1].payload["status"] == "completed" and time.monotonic() - started < 60
    resurrect = next(e.payload for e in events if e.node == "api_resurrector" and e.state == "completed")
    indexing = resurrect["indexing"]
    assert indexing["status"] == "indexed" and indexing["reason"] == "sampled"
    assert 0 < indexing["record_count"] < n


_PEAK_SCRIPT = textwrap.dedent(
    """
    import json, resource, sys
    from app.services.embeddings import HashEmbeddingProvider
    from app.services.ml import MlEntity, score_entities
    import time
    n = 300_000
    rows = tuple((f"{100000 + i}", str(i % 997 + 1), f"{i % 9 + 1}.{i % 90 + 10}") for i in range(n))
    entity = MlEntity("big", (("id", "string"), ("qty", "integer"), ("price", "decimal")), rows, tuple(range(1, n + 1)))
    outcome = score_entities([entity], HashEmbeddingProvider(), time.monotonic() + 120)
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    print(json.dumps({"peak_mb": peak / (1024 * 1024) if sys.platform == "darwin" else peak / 1024,
                      "points": len(outcome.points)}))
    """
)


def test_scoring_300k_rows_stays_well_inside_the_instance_memory():
    # Before the budgets this peaked above 3 GB; the production instance has 2 GiB for everything. The limit leaves
    # room for the interpreter and scikit-learn (about 400 MB) plus the 300,000 rows the test itself holds.
    out = subprocess.run([sys.executable, "-c", _PEAK_SCRIPT], capture_output=True, text=True, timeout=300)
    assert out.returncode == 0, out.stderr[-2000:]
    result = json.loads(out.stdout.strip().splitlines()[-1])
    assert result["points"] > 0
    assert result["peak_mb"] < 1_100, result
