"""Self-check for the markdown renderer. Run: python test_corpus.py"""

from build_corpus import render, slug


def test_renders_name_and_description():
    md = render(
        {
            "datasetId": "d_abc",
            "name": "Resale Flat Prices",
            "description": "Notes: 1. Floor area includes recess area.\r\n\r\n2. Excludes relatives.",
            "managedByAgencyName": "Housing & Development Board",
            "format": "CSV",
            "lastUpdatedAt": "2025-03-04",
        }
    )
    assert "\r" not in md, "CRLF must be normalised"
    assert md.startswith("---\n")
    fm = md.split("---\n", 2)[1]
    assert fm == 'agency: "Housing & Development Board"\nformat: "CSV"\n'
    assert "d_abc" not in md and "2025" not in md, "id/date live in filename and API, not the embedding"
    assert "# Resale Flat Prices" in md
    assert "2. Excludes relatives." in md
    # Body is only the heading + description — no column tables, no agency prose.
    body = md.split("---\n", 2)[2]
    assert body.strip().count("#") == 1


def test_empty_description_falls_back_to_name_only():
    md = render({"datasetId": "d_x", "name": "Thing", "description": "   "})
    body = md.split("---\n", 2)[2].strip()
    assert body == "# Thing"


def test_missing_description_key():
    md = render({"datasetId": "d_x", "name": "Thing"})
    assert "# Thing" in md


def test_slug_handles_ampersand_and_empty():
    assert slug("Housing & Development Board") == "housing-development-board"
    assert slug("") == "unknown"
    assert slug(None) == "unknown"
    assert len(slug("x" * 200)) <= 60


if __name__ == "__main__":
    for name, fn in sorted(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"ok {name}")
    print("all passed")
