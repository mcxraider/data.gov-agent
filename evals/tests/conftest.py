import shutil
import sys
from pathlib import Path

import pytest

SRC = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SRC / "scripts"))

import common as c  # noqa: E402
import eval as ev  # noqa: E402

HUMAN = ["q011", "q012", "q013", "q014", "q015"]


@pytest.fixture
def root(tmp_path, monkeypatch):
    for d in ("templates", "prompts", "data"):
        shutil.copytree(SRC / d, tmp_path / d)
    shutil.copyfile(SRC / "methodology.md", tmp_path / "methodology.md")
    monkeypatch.setattr(ev, "repo_provenance", lambda: {"git_commit": "abc", "git_dirty": [], "files": {
        "services/hermes/SOUL.md": "s", "services/hermes/config.yaml": "y"}, "corpus": {"documents": 1, "fingerprint": "f" * 64}})
    monkeypatch.setattr(ev, "stack_provenance", lambda: {"hermes_revision": {"out": "rev"}, "deployed_files": {}})
    return tmp_path


def fill(paths: c.Paths) -> None:
    cfg = c.read_json(paths.config)
    cfg.update(status="complete", evaluation_date="2026-10-28", human_case_ids=HUMAN)
    cfg["profile"].update(role="Policy maker")
    cfg["reference"].update(model="claude-opus-5-5", effort="high")
    cfg["grader"].update(model="gpt-6.1-sol")
    c.write_json(paths.config, cfg)
    ov = c.read_json(paths.overrides)
    for r in ov["questions"]:
        r.update(chart_required=r["id"] in HUMAN, relative_time="not_applicable", behaviour_class="standard")
    c.write_json(paths.overrides, ov)


@pytest.fixture
def frozen(root):
    paths = c.Paths("t-1", root)
    ev.cmd_init(paths, None)
    fill(paths)
    assert ev.cmd_freeze(paths, None) == 0
    return paths
