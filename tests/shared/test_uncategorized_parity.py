"""ABU-59 parity: the server's is_unfiled_category (shared/rule_engine.py) must agree with the
client's isUncategorized (src/context.tsx). Both this test and
src/__tests__/uncategorizedParity.logic.test.ts load the SAME committed fixture
(tests/fixtures/uncategorized_parity.json), so accidental drift on either side reddens. This half
pins the SERVER rule, the one predicate behind the uncategorized count, list and Insights slice."""

import json
import pathlib

import pytest

_FIXTURE = pathlib.Path(__file__).resolve().parents[1] / "fixtures" / "uncategorized_parity.json"
_DATA = json.loads(_FIXTURE.read_text())
_TAXONOMY_IDS = {category["id"] for category in _DATA["categories"]}


@pytest.mark.parametrize("case", _DATA["cases"], ids=[case["name"] for case in _DATA["cases"]])
def test_is_unfiled_category_reproduces_the_parity_fixture(rule_engine, case):
    category = case["transaction"].get("category")
    assert rule_engine.is_unfiled_category(category, _TAXONOMY_IDS) == case["uncategorized"]
