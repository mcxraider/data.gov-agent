import common as c
import eval as ev


def case(paths, q, output, events=""):
    d = paths.case(q)
    c.write_json(d / "state.json", {"session_id": f"s-{q}", "run_id": f"r-{q}", "outcome": "completed"})
    c.write_json(d / "terminal.json", {"status": "completed", "output": output})
    (d / "events.jsonl").write_text(events)
    return d


def test_charts_copied_by_strict_name_and_transcript_saved(frozen, tmp_path):
    charts = tmp_path / "charts"
    charts.mkdir()
    (charts / "abcdef012345.png").write_bytes(b"png")
    (tmp_path / "secret.png").write_bytes(b"no")
    d = case(frozen, "q001", "See ![c](/api/charts/abcdef012345.png) and ../secret.png and https://x/y.png d_" + "b" * 32)
    seen = []
    ev.collect(frozen, charts_dir=charts, exporter=lambda s: (seen.append(s), (True, '{"role":"user"}\n', ""))[1])
    e = c.read_json(d / "evidence.json")
    assert seen == ["s-q001"] and (d / "transcript.jsonl").read_text().startswith('{"role"')
    assert e["charts"] == {"abcdef012345.png": c.sha256_bytes(b"png")} and e["complete"]
    assert e["dataset_ids"] == ["d_" + "b" * 32]
    assert sorted(p.name for p in (d / "artifacts").iterdir()) == ["abcdef012345.png"]
    ev.collect(frozen, charts_dir=charts, exporter=lambda s: (seen.append(s), (True, "x", ""))[1])
    assert seen == ["s-q001"]  # transcript is not re-exported


def test_failures_are_recorded_not_skipped(frozen, tmp_path):
    d = case(frozen, "q001", "chart 0123456789ab.png")
    ev.collect(frozen, charts_dir=tmp_path, exporter=lambda s: (False, "", "no such session"))
    e = c.read_json(d / "evidence.json")
    assert not e["complete"]
    assert any("transcript export failed: no such session" in p for p in e["problems"])
    assert any("0123456789ab.png referenced but not found" in p for p in e["problems"])
