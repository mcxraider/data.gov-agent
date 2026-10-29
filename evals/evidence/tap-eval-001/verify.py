"""Verify published evidence and recompute text scores offline (Python standard library)."""
import hashlib
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent
QIDS = {f'q{n:03}' for n in range(1, 51)}


def read(path):
    return json.loads((ROOT / path).read_text())


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'),
                                     ensure_ascii=False).encode()).hexdigest()


def verify():
    manifest = read('manifest.json')
    paths = [entry['path'] for entry in manifest['files']]
    assert len(paths) == len(set(paths)), 'Duplicate manifest paths'
    for entry in manifest['files']:
        path = ROOT / entry['path']
        assert path.resolve().is_relative_to(ROOT), 'Path outside bundle'
        assert hashlib.sha256(path.read_bytes()).hexdigest() == entry['sha256'], entry['path']
    questions = {q['id']: q for q in read('frozen/questions.json')['questions']}
    assert set(questions) == QIDS
    original, final = {}, {}
    for qid in sorted(QIDS):
        g = read(f'grades/{qid}.json')
        assert g['status'] == 'graded' and g['question_id'] == qid
        assert digest(g['request']) == g['input_sha256'], qid
        assert digest({'q': qid, 'in': g['input_sha256'], 'j': g['judgment']}) == g['judgment_id']
        raw = g['raw_response']['content'].strip()
        if raw.startswith('```'):
            raw = raw.split('\n', 1)[1].rsplit('```', 1)[0].strip()
        assert json.loads(raw) == g['judgment'], qid
        content = json.loads(g['request']['messages'][1]['content'])
        assert content['question'] == questions[qid]['effective_question'], qid
        assert content['hermes_answer'] == (ROOT / f'agent-answer/{qid}.md').read_text(), qid
        assert content['reference']['answer'] == (ROOT / f'claude-answer/{qid}.md').read_text(), qid
        assert read(f'execution/{qid}.json')['status'] == 'completed', qid
        original[qid] = final[qid] = g['judgment']['label']
    adjudications = sorted((ROOT / 'adjudications').glob('*.json'))
    seen = set()
    for path in adjudications:
        a = json.loads(path.read_text())
        qid = a['question_id']
        assert qid in QIDS and qid not in seen and a['status'] == 'complete'
        seen.add(qid)
        assert a['supersedes'] == {'kind': 'automated', 'judgment_id': read(f'grades/{qid}.json')['judgment_id']}
        for key, folder in [('answer_sha256', 'agent-answer'), ('reference_sha256', 'claude-answer')]:
            assert a['input_hashes'][key] == hashlib.sha256((ROOT / folder / f'{qid}.md').read_bytes()).hexdigest()
        final[qid] = a['corrected_label']
    summary = read('summary.json')
    for name, labels in [('original', original), ('adjudicated', final)]:
        counts = Counter(labels.values())
        expected = summary['automated'][name]
        for label in ['pass', 'fail', 'needs_review']:
            assert counts[label] == expected[label], (name, label)
        assert expected['assigned'] == len(QIDS)
        assert expected['pass_rate'] == counts['pass'] / len(QIDS)
    assert {p.name for p in adjudications} == set(summary['adjudication_files'])
    assert len(adjudications) == 11
    print(f'Checksums, 50 answer pairs, grader inputs/responses and 11 adjudications verified. '
          f'Original: {Counter(original.values())}. Final: {Counter(final.values())}.')


if __name__ == '__main__':
    verify()
