"""Shared stand-ins for ``get_transactions_by_date_range`` (WHIT-767).

Each records ``self.calls`` as ``(account_id, start, end, limit, cursor)``. On the
pytest path via ``pythonpath = tests/shared`` (pytest.ini).
"""

import copy
import threading


class _OneAccountRepo:
    """Account-blind stand-ins serve their rows to one account only, so read_window's
    concurrent per-account reads don't multiply or split them. The first account to ask
    owns the rows; the claim is locked, so parallel reads can't both win it."""

    def __init__(self):
        self._lock = threading.Lock()
        self._owner = None
        self.calls = []

    def _owns(self, account_id):
        with self._lock:
            if self._owner is None:
                self._owner = account_id
            return account_id == self._owner


class _DateFilteringTransactionRepo(_OneAccountRepo):
    """Inclusive date filter like DynamoDB `between`, served once (then empty), as copies."""

    def __init__(self, transactions):
        super().__init__()
        self._transactions = list(transactions)
        self._served = False

    def get_transactions_by_date_range(self, account_id, start_date, end_date, limit=20, cursor=None):
        self.calls.append((account_id, start_date, end_date, limit, cursor))
        if not self._owns(account_id) or self._served:
            return [], None
        self._served = True
        return [dict(t) for t in self._transactions if start_date <= t["date"] <= end_date], None


class _QueuedTransactionRepo(_OneAccountRepo):
    """Ignores the other arguments and serves queued (items, cursor) pages, then ([], None).

    ``pages=`` items are served as given, not copied.
    """

    def __init__(self, transactions=None, pages=None):
        super().__init__()
        if pages is None:
            pages = [(list(transactions or []), None)]
        self._pages = list(pages)

    def get_transactions_by_date_range(self, account_id, start_date, end_date, limit=20, cursor=None):
        self.calls.append((account_id, start_date, end_date, limit, cursor))
        if not self._owns(account_id) or not self._pages:
            return [], None
        return self._pages.pop(0)


class _AccountTransactionRepo:
    """Serves copies of the rows on the asked account whose date is inside the bounds."""

    def __init__(self, rows):
        self._rows = list(rows)
        self.calls = []

    def get_transactions_by_date_range(self, account_id, start_date, end_date, limit=20, cursor=None):
        self.calls.append((account_id, start_date, end_date, limit, cursor))
        page = [dict(row) for row in self._rows
                if row["account_id"] == account_id and start_date <= row["date"] <= end_date]
        return page, None


class _WindowKeyedTransactionRepo(_OneAccountRepo):
    """Serves copies of the (start, end) window's rows to one account only."""

    def __init__(self, by_window):
        super().__init__()
        self._by_window = by_window

    def get_transactions_by_date_range(self, account_id, start_date, end_date, limit=20, cursor=None):
        self.calls.append((account_id, start_date, end_date, limit, cursor))
        if not self._owns(account_id):
            return [], None
        return [dict(t) for t in self._by_window.get((start_date, end_date), [])], None


class _AccountPagesTransactionRepo:
    """Serves each account's queued (items, cursor) pages in order, then ([], None).

    Pages are deep copies: callers edit rows in place (pop pk/sk), which must not
    corrupt the seed or a later page.
    """

    def __init__(self, pages_by_account=None):
        self._pages = {account_id: list(pages) for account_id, pages in (pages_by_account or {}).items()}
        self.calls = []

    def get_bank_synced_at(self):
        return {}

    def get_transactions_by_date_range(self, account_id, start_date, end_date, limit=20, cursor=None):
        self.calls.append((account_id, start_date, end_date, limit, cursor))
        queue = self._pages.get(account_id)
        if not queue:
            return [], None
        items, next_cursor = queue.pop(0)
        return copy.deepcopy(items), next_cursor


class _EndlessTransactionRepo:
    """Serves copies of the same page on every call with a cursor that never clears."""

    def __init__(self, page=()):
        self._page = list(page)
        self.calls = []

    def get_transactions_by_date_range(self, account_id, start_date, end_date, limit=20, cursor=None):
        self.calls.append((account_id, start_date, end_date, limit, cursor))
        return [dict(row) for row in self._page], {"page": len(self.calls)}


class _PagedStoreTransactionRepo:
    """A re-readable store: copies of the account's rows from start, two at a time,
    with an integer offset cursor and None on the last page."""

    _PAGE_SIZE = 2

    def __init__(self, rows_by_account):
        self.rows_by_account = rows_by_account
        self.calls = []

    def get_transactions_by_date_range(self, account_id, start_date, end_date, limit=20, cursor=None):
        self.calls.append((account_id, start_date, end_date, limit, cursor))
        rows = [row for row in self.rows_by_account.get(account_id, [])
                if start_date <= row["date"]]
        offset = cursor or 0
        next_offset = offset + self._PAGE_SIZE
        page = [dict(row) for row in rows[offset:next_offset]]
        if next_offset >= len(rows):
            return page, None
        return page, next_offset
