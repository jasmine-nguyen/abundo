"""Each test suite runs on a push to main exactly when its pull request would; drafts skip CI.

Both test workflows fire on `push` to main with the SAME `paths` list as their
`pull_request` trigger, so a server-only or docs merge skips the app suite and the
reverse. Drifting lists either waste billed Actions minutes or let code reach main
untested. Draft pull requests run no checks; marking one ready (`ready_for_review`)
runs them, so a PR is never merged without its checks having run.
Hand-parsed via _workflow_paths (no PyYAML on the CI runner).
"""

import fnmatch
import pathlib
import re

import pytest

import _workflow_paths

_REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
_WORKFLOWS = _REPO_ROOT / ".github" / "workflows"

_SKIPS_DRAFTS = "!github.event.pull_request.draft"


def _event_block(text: str, event: str):
    """The `event:` block under `on:` — every following line indented deeper than the key."""
    return re.search(
        rf"^(?P<indent>[ \t]*){event}:[ \t]*\n(?P<body>(?:(?P=indent)[ \t]+.*\n|[ \t]*\n)*)", text, re.M
    )


@pytest.mark.parametrize("workflow", ["client-tests.yml", "python-tests.yml"])
def test_main_push_runs_on_the_same_paths_as_pull_requests(workflow):
    text = (_WORKFLOWS / workflow).read_text()

    push_block = _event_block(text, "push")
    assert push_block, f"{workflow} no longer declares an on.push trigger"
    push_body = push_block.group("body")
    assert re.search(r"^\s*branches:\s*\[\s*main\s*\]\s*$", push_body, re.M), (
        f"{workflow} must still run on pushes to main (`branches: [main]` under push:)"
    )
    # GitHub rejects a trigger with both `paths:` and `paths-ignore:`, and then nothing runs at all.
    assert not re.search(r"^\s*paths-ignore:", push_body, re.M), (
        f"{workflow}'s push trigger must filter with `paths:` (same as pull_request), not `paths-ignore:`"
    )

    push_paths = _workflow_paths.push_paths(text)
    pull_request_paths = _workflow_paths.pull_request_paths(text)
    assert push_paths == pull_request_paths, (
        f"{workflow}: on.push.paths must equal on.pull_request.paths. "
        f"Only on push: {sorted(set(push_paths) - set(pull_request_paths))}; "
        f"only on pull_request: {sorted(set(pull_request_paths) - set(push_paths))}"
    )


def test_a_change_to_a_pytest_guarded_file_runs_the_server_suite():
    # pytest guards files outside the server dirs: every workflow (this file,
    # test_ci_security_guards.py's read-only token, test_twin_guards_job.py), terraform/
    # (tests/shared/_terraform.py) and the build script (test_lambda_api_build_staging.py).
    # python-tests.yml must fire when any one changes; otherwise a PR or merge that breaks
    # a guarded file lands green.
    text = (_WORKFLOWS / "python-tests.yml").read_text()
    pull_request_paths = _workflow_paths.pull_request_paths(text)
    guarded = [f".github/workflows/{workflow.name}" for workflow in sorted(_WORKFLOWS.glob("*.yml"))]
    guarded += [
        path.relative_to(_REPO_ROOT).as_posix() for path in sorted((_REPO_ROOT / "terraform").glob("*.tf"))
    ]
    guarded.append("scripts/build_terraform_artifacts.sh")
    unguarded = [
        path for path in guarded
        if not any(fnmatch.fnmatchcase(path, pattern) for pattern in pull_request_paths)
    ]
    assert not unguarded, f"python-tests.yml does not run when these files change: {unguarded}"


# workflow -> (jobs that must skip drafts, jobs that must NOT carry the draft condition).
# None means every job in the workflow.
_DRAFT_GUARDS = {
    "client-tests.yml": (None, set()),
    "python-tests.yml": (None, set()),
    "twin-guards.yml": (None, set()),
    # `apply` is the manual deploy gate (workflow_dispatch) and stays unchanged.
    "deploy.yml": ({"verify-build-script", "plan"}, {"apply"}),
}


@pytest.mark.parametrize("workflow", sorted(_DRAFT_GUARDS))
def test_pull_request_checks_skip_drafts_and_run_when_marked_ready(workflow):
    text = (_WORKFLOWS / workflow).read_text()

    pull_request_block = _event_block(text, "pull_request")
    assert pull_request_block, f"{workflow} no longer declares an on.pull_request trigger"
    types = re.search(r"^\s*types:\s*\[(?P<types>[^\]]*)\]", pull_request_block.group("body"), re.M)
    assert types and "ready_for_review" in types.group("types"), (
        f"{workflow}'s pull_request trigger must list `ready_for_review` in `types:`; without it "
        "marking a draft ready never runs the checks, so the PR merges untested"
    )

    job_conditions = _job_conditions(text)
    guarded, unguarded = _DRAFT_GUARDS[workflow]
    if guarded is None:
        guarded = set(job_conditions)
    assert guarded <= set(job_conditions), f"{workflow} is missing jobs {sorted(guarded - set(job_conditions))}"
    for job in sorted(guarded):
        assert _SKIPS_DRAFTS in job_conditions[job], (
            f"{workflow} job `{job}` must skip draft PRs: its `if:` needs `{_SKIPS_DRAFTS}` "
            f"(found {job_conditions[job]!r})"
        )
    for job in sorted(unguarded):
        assert job in job_conditions, f"{workflow} no longer has job `{job}`"
        assert _SKIPS_DRAFTS not in job_conditions[job], (
            f"{workflow} job `{job}` is not a pull-request check and must not carry the draft condition"
        )


def _job_conditions(text: str) -> dict:
    """Each top-level job under `jobs:` mapped to its job-level `if:` (folded blocks joined), or ""."""
    lines = text.splitlines()
    start = next(index for index, line in enumerate(lines) if line.rstrip() == "jobs:")
    conditions, job, job_column, key_column = {}, None, None, None
    for index in range(start + 1, len(lines)):
        raw = lines[index]
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        column = len(raw) - len(raw.lstrip())
        if column == 0:
            break
        if job_column is None:
            job_column = column
        if column == job_column:
            job = line.rstrip(":")
            conditions[job], key_column = "", None
            continue
        if key_column is None:
            key_column = column
        if column != key_column or not line.startswith("if:"):
            continue
        value = line[len("if:"):].strip()
        if value in (">-", ">", "|", "|-"):
            folded = []
            for continuation in lines[index + 1:]:
                if continuation.strip() and len(continuation) - len(continuation.lstrip()) <= key_column:
                    break
                folded.append(continuation.strip())
            value = " ".join(part for part in folded if part)
        conditions[job] = value
    assert conditions, "parsed zero jobs — the reader no longer understands the workflow's shape"
    return conditions
