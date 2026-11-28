"""Row budgets for the stages whose memory grows with the row count (embeddings, PCA, points, the search index).

A 4.8 MB CSV holds about 300,000 rows, and a 384-dimension vector per row is more memory than the instance has. Past
`MAX_ROWS` in total, every entity is sampled at about the same rate. Rows that were flagged always make the cut, so
sampling thins out the healthy rows and never the findings."""

from collections.abc import Mapping, Sequence

import numpy as np

MAX_ROWS = 20_000
# Small entities stay whole even in a big file: thinning a 40-row lookup table to 2 rows would only hide it.
MIN_ENTITY_ROWS = 1_000


def row_budgets(counts: Mapping[str, int], cap: int = MAX_ROWS) -> dict[str, int]:
    total = sum(counts.values())
    if total <= cap:
        return dict(counts)
    return {name: min(n, max(MIN_ENTITY_ROWS, cap * n // total)) for name, n in counts.items()}


def pick_rows(n: int, budget: int, priority: Sequence[int] = ()) -> np.ndarray:
    """Sorted row positions to keep: `priority` first (in the order given, up to `budget`), then an even stride over
    the rest. Deterministic, so the same upload always yields the same sample."""
    if budget >= n:
        return np.arange(n, dtype=np.int64)
    chosen = np.fromiter(dict.fromkeys(priority), dtype=np.int64)[:budget]
    room = budget - chosen.size
    if room > 0:
        mask = np.ones(n, dtype=bool)
        mask[chosen] = False
        rest = np.flatnonzero(mask)
        if rest.size > room:
            rest = rest[np.linspace(0, rest.size - 1, room).astype(np.int64)]
        chosen = np.concatenate([chosen, rest])
    return np.sort(chosen)
