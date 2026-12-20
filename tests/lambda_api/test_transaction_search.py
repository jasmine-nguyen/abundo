"""Tests for the Transactions-tab search over ALL history (WHIT-576): the pure matcher in
lambda_api/transaction_search.py and the GET /transactions/search route.

The bug: the app filtered only its loaded feed pages (30 rows each), so an older match showed
"No matches". The route reads every row once, so a match deep in one account's history is
found. The real repository pages at MAX_PAGE_SIZE, so the deep case genuinely crosses a page
boundary.
"""

import json
import pathlib

import pytest

from _api_event import api_event
from _budget_endpoint_fakes import _FakeCategoryRepo
from _feed_fakes import ANZ, SPENDING, HOMELOAN, WESTPAC, date_reads, real_repos, _row

_FIXTURE = json.loads(
    (pathlib.Path(__file__).resolve().parents[1] / "fixtures" / "transaction_search_parity.json").read_text()
)


_CATEGORIES = _FakeCategoryRepo(_FIXTURE["categories"])


def _search_event(params):
    return api_event("GET", "/transactions/search", query=params)


def _search(handler, repo, params):
    return handler.get_transactions_search(_search_event(params), repo, _CATEGORIES)


def _body(response):
    assert response["statusCode"] == 200
    return json.loads(response["body"])


# --- parity with the app's matcher ------------------------------------------


@pytest.mark.parametrize("case", _FIXTURE["cases"], ids=lambda case: case["name"])
def test_matcher_reproduces_every_shared_parity_case(transaction_search, case):
    category_names = {category["id"]: category["name"] for category in _FIXTURE["categories"]}
    assert transaction_search.transaction_matches_search(case["txn"], case["query"], category_names) is case["match"]


@pytest.mark.parametrize("case", _FIXTURE["filterCases"], ids=lambda case: case["name"])
def test_filter_reproduces_every_shared_parity_case(transaction_search, case):
    filters = case["filters"]
    assert transaction_search.transaction_matches_filters(
        case["txn"], filters["account"], filters["from"], filters["to"]) is case["match"]


def test_server_settings_match_the_shared_fixture(transaction_search):
    assert transaction_search.SEARCH_QUERY_MAX_LEN == _FIXTURE["queryMaxLength"]


# --- the route: whole history -----------------------------------------------


def test_finds_a_match_deeper_than_the_first_page(handler):
    # The "steven" bug: 150 newer ANZ rows push the match past one MAX_PAGE_SIZE page.
    newer = [_row(ANZ, f"2026-08-{day:02d}", f"a{index}", merchant_name="Coles", description="COLES", amount=-5)
             for index, day in enumerate([1 + index % 28 for index in range(150)])]
    old = _row(ANZ, "2025-01-03", "old", merchant_name="Steven Nguyen", description="OSKO", amount=-50)
    table, repo, _ = real_repos({ANZ: newer + [old]})

    body = _body(_search(handler, repo, {"q": "steven"}))

    assert [txn["transaction_id"] for txn in body["transactions"]] == ["old"]
    assert body["truncated"] is False
    anz_cursors = [call[4] for call in date_reads(table) if call[0] == ANZ]
    assert any(cursor is not None for cursor in anz_cursors), "the scan must page past ANZ's first page"


def test_matches_every_account_newest_first_with_feed_tie_order(handler):
    table, repo, _ = real_repos({
        ANZ: [_row(ANZ, "2026-07-10", "a1", description="GIFT FOR STEVEN", amount=-1)],
        SPENDING: [_row(SPENDING, "2026-07-12", "s1", description="STEVEN", amount=-1)],
        HOMELOAN: [_row(HOMELOAN, "2026-07-10", "h1", description="steven loan", amount=-1)],
        WESTPAC: [_row(WESTPAC, "2026-07-11", "w1", description="Steven", amount=-1),
                  _row(WESTPAC, "2026-07-11", "w2", description="nobody", amount=-1)],
    })

    body = _body(_search(handler, repo, {"q": "steven"}))

    # Equal 07-10 dates keep ACCOUNT_ID_MAP order (ANZ before the home loan), as the feed does.
    assert [txn["transaction_id"] for txn in body["transactions"]] == ["s1", "w1", "a1", "h1"]


def test_matches_on_category_name(handler):
    table, repo, _ = real_repos({ANZ: [_row(ANZ, "2026-07-10", "a1", description="PHO", amount=-1, category="eating_out"),
                               _row(ANZ, "2026-07-09", "a2", description="COLES", amount=-1, category="groceries")]})

    body = _body(_search(handler, repo, {"q": "eating out"}))

    assert [txn["transaction_id"] for txn in body["transactions"]] == ["a1"]


def test_uncategorized_tab_keeps_only_unfiled_matches(handler):
    table, repo, _ = real_repos({ANZ: [
        _row(ANZ, "2026-07-10", "null", description="STEVEN", amount=-1, category=None),
        _row(ANZ, "2026-07-09", "enum", description="STEVEN", amount=-1, category="FOOD_AND_DRINK"),
        _row(ANZ, "2026-07-08", "filed", description="STEVEN", amount=-1, category="groceries"),
        _row(ANZ, "2026-07-07", "income", description="STEVEN", amount=100, category="income"),
    ]})

    body = _body(_search(handler, repo, {"q": "steven", "tab": "uncategorized"}))

    assert [txn["transaction_id"] for txn in body["transactions"]] == ["null", "enum"]


def test_caps_results_and_flags_truncated(handler, transaction_search):
    limit = transaction_search.SEARCH_RESULT_LIMIT
    rows = [_row(ANZ, f"2026-{1 + index // 28 % 12:02d}-{1 + index % 28:02d}", f"a{index}",
                 description="STEVEN", amount=-1) for index in range(limit + 1)]

    body = _body(_search(handler, real_repos({ANZ: rows})[1], {"q": "steven"}))

    assert len(body["transactions"]) == limit
    assert body["truncated"] is True
    dates = [txn["date"] for txn in body["transactions"]]
    assert dates == sorted(dates, reverse=True)


def test_match_count_and_total_cover_every_match_past_the_cap(handler, transaction_search):
    limit = transaction_search.SEARCH_RESULT_LIMIT
    rows = [_row(ANZ, f"2026-{1 + index // 28 % 12:02d}-{1 + index % 28:02d}", f"a{index}",
                 description="STEVEN", amount=-1.25) for index in range(limit + 1)]
    rows.append(_row(ANZ, "2026-07-10", "refund", description="STEVEN REFUND", amount=0.4))
    rows.append(_row(ANZ, "2026-07-10", "other", description="COLES", amount=-99))

    body = _body(_search(handler, real_repos({ANZ: rows})[1], {"q": "steven"}))

    assert body["truncated"] is True
    assert body["matchCount"] == limit + 2
    assert body["matchTotal"] == round((limit + 1) * -1.25 + 0.4, 2)


def test_match_total_is_summed_in_whole_cents_over_the_tabs_matches(handler):
    # [A6] 0.1 + 0.2 summed as floats is 0.30000000000000004; the filed row isn't on this tab.
    _, repo, _ = real_repos({ANZ: [
        _row(ANZ, "2026-07-10", "a", description="STEVEN", amount=0.1, category=None),
        _row(ANZ, "2026-07-09", "b", description="STEVEN", amount=0.2, category=None),
        _row(ANZ, "2026-07-08", "filed", description="STEVEN", amount=-5, category="groceries"),
    ]})

    body = _body(_search(handler, repo, {"q": "steven", "tab": "uncategorized"}))

    assert (body["truncated"], body["matchCount"], body["matchTotal"]) == (False, 2, 0.3)


def test_exactly_the_limit_is_not_truncated(handler, transaction_search):
    limit = transaction_search.SEARCH_RESULT_LIMIT
    rows = [_row(ANZ, "2026-07-10", f"a{index}", description="STEVEN", amount=-1) for index in range(limit)]

    body = _body(_search(handler, real_repos({ANZ: rows})[1], {"q": "steven"}))

    assert len(body["transactions"]) == limit
    assert body["truncated"] is False


# --- bad input --------------------------------------------------------------


@pytest.mark.parametrize("params", [None, {}, {"q": ""}, {"q": "   "}])
def test_blank_query_is_a_400_without_scanning(handler, params):
    table, repo, _ = real_repos({})
    response = handler.get_transactions_search(_search_event(params), repo, _CATEGORIES)
    assert response["statusCode"] == 400
    assert date_reads(table) == [], "bad input must not pay for a whole-history scan"


def test_query_length_limit(handler, transaction_search):
    max_len = transaction_search.SEARCH_QUERY_MAX_LEN
    assert _search(handler, real_repos()[1], {"q": "a" * max_len})["statusCode"] == 200
    too_long_table, too_long, _ = real_repos({})
    assert _search(handler, too_long, {"q": "a" * (max_len + 1)})["statusCode"] == 400
    assert date_reads(too_long_table) == []


@pytest.mark.parametrize("tab", ["budgets", "Uncategorized"])  # case-sensitive: the app sends lower-case
def test_unknown_tab_is_a_400_without_scanning(handler, tab):
    table, repo, _ = real_repos({})
    assert _search(handler, repo, {"q": "steven", "tab": tab})["statusCode"] == 400
    assert date_reads(table) == []


# --- account and date filters (ABU-139) -------------------------------------


_FILTER_ROWS = {
    ANZ: [_row(ANZ, "2026-06-30", "anz-june", description="COLES", amount=-1),
          _row(ANZ, "2026-07-15", "anz-july", description="COLES", amount=-1)],
    SPENDING: [_row(SPENDING, "2026-07-01", "up-july-1", description="WOOLWORTHS", amount=-1),
               _row(SPENDING, "2026-07-31", "up-july-31", description="COLES", amount=-1),
               _row(SPENDING, "2026-08-01", "up-august", description="COLES", amount=-1)],
}


@pytest.mark.parametrize("params, expected", [
    ({"account": SPENDING}, ["up-august", "up-july-31", "up-july-1"]),
    ({"from": "2026-07-01", "to": "2026-07-31"}, ["up-july-31", "anz-july", "up-july-1"]),
    ({"q": "", "from": "2026-07-31"}, ["up-august", "up-july-31"]),
    ({"to": "2026-06-30"}, ["anz-june"]),
    ({"q": "coles", "account": SPENDING, "to": "2026-07-31"}, ["up-july-31"]),
], ids=["account only", "date range, no q", "from only", "to only", "q with account and date"])
def test_filters_by_account_and_date_over_all_history(handler, params, expected):
    _, repo, _ = real_repos(_FILTER_ROWS)

    body = _body(_search(handler, repo, params))

    assert [txn["transaction_id"] for txn in body["transactions"]] == expected
    assert body["matchCount"] == len(expected)


def test_timestamped_rows_on_the_from_and_to_days_are_inside_the_range(handler):
    # [A7] The read is floored at `from` and `to` applies after it: a time-stamped row on either
    # end day still counts, and the uncategorized tab narrows alongside the filters.
    _, repo, _ = real_repos({SPENDING: [
        _row(SPENDING, "2026-06-30T23:59:00+10:00", "before", description="COLES", amount=-1),
        _row(SPENDING, "2026-07-01T00:05:00+10:00", "first-day", description="COLES", amount=-1),
        _row(SPENDING, "2026-07-31T23:59:00+10:00", "last-day", description="COLES", amount=-1),
        _row(SPENDING, "2026-07-15", "filed", description="COLES", amount=-1, category="groceries"),
        _row(SPENDING, "2026-08-01T00:01:00+10:00", "after", description="COLES", amount=-1),
    ]})

    body = _body(_search(handler, repo, {
        "tab": "uncategorized", "account": SPENDING, "from": "2026-07-01", "to": "2026-07-31"}))

    assert [txn["transaction_id"] for txn in body["transactions"]] == ["last-day", "first-day"]


@pytest.mark.parametrize("params", [
    {"q": "coles", "from": "2026-13-01"},
    {"q": "coles", "from": "20260701"},
    {"q": "coles", "to": "not-a-date"},
    {"q": "coles", "from": "2026-07-31", "to": "2026-07-01"},
    {"q": "coles", "account": "no-such-account"},
], ids=["bad from", "compact from", "bad to", "from after to", "unknown account"])
def test_bad_filter_is_a_400_without_scanning(handler, params):
    table, repo, _ = real_repos({})
    assert _search(handler, repo, params)["statusCode"] == 400
    assert date_reads(table) == []
