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

import pytest

import _workflow_paths

_REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
_WORKFLOWS = _REPO_ROOT / ".github" / "workflows"


@pytest.mark.parametrize("workflow", ["client-tests.yml", "python-tests.yml"])
def test_main_push_runs_on_the_same_paths_as_pull_requests(workflow):
    text = (_WORKFLOWS / workflow).read_text()

    push_lines = _workflow_paths.push_lines(text)
    assert "branches: [main]" in push_lines, (
        f"{workflow} must still run on pushes to main (`branches: [main]` under push:)"
    )
    # GitHub rejects a trigger with both `paths:` and `paths-ignore:`, and then nothing runs at all.
    assert "paths-ignore:" not in push_lines, (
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
    pull_request_paths = _workflow_paths.pull_request_paths((_WORKFLOWS / "python-tests.yml").read_text())
    guarded = [path.relative_to(_REPO_ROOT).as_posix() for path in sorted(_WORKFLOWS.glob("*.yml"))]
    guarded += [path.relative_to(_REPO_ROOT).as_posix() for path in sorted((_REPO_ROOT / "terraform").rglob("*.tf"))]
    guarded.append("scripts/build_terraform_artifacts.sh")
    unguarded = [
        path for path in guarded
        if not any(fnmatch.fnmatchcase(path, pattern) for pattern in pull_request_paths)
    ]
    assert not unguarded, f"python-tests.yml does not run when these files change: {unguarded}"


_PULL_REQUEST_WORKFLOWS = sorted(
    path.name for path in _WORKFLOWS.glob("*.yml")
    if "pull_request:" in (line.strip() for line in path.read_text().splitlines())
)


@pytest.mark.parametrize("workflow", _PULL_REQUEST_WORKFLOWS)
def test_pull_request_checks_skip_drafts_and_run_when_marked_ready(workflow):
    text = (_WORKFLOWS / workflow).read_text()

    assert "ready_for_review" in _workflow_paths.pull_request_types(text), (
        f"{workflow}'s pull_request trigger must list `ready_for_review` in `types:`; without it "
        "marking a draft ready never runs the checks, so the PR merges untested"
    )
    # Every job that can run on a pull request skips drafts. Only a manual job (deploy's
    # `apply`, the workflow_dispatch gate) is exempt.
    for job, condition in _workflow_paths.job_conditions(text).items():
        if "workflow_dispatch" in condition:
            continue
        assert "!github.event.pull_request.draft" in condition, (
            f"{workflow} job `{job}` must skip draft PRs: its `if:` needs "
            f"`!github.event.pull_request.draft` (found {condition!r})"
        )
