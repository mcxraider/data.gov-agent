"""Export only these evaluation sessions, excluding system prompts and reasoning."""
import json
import sqlite3
from pathlib import Path

PROMPTS = {
    '01-coe': 'Did Category A COE prices rise after the May 2022 rule change?',
    '02-mrt': 'What was average daily MRT ridership in 2024?',
    '03-punggol': 'How has the median 4-room resale price in Punggol changed from 2017 to 2024?',
}
c = sqlite3.connect('file:/state/state.db?mode=ro', uri=True)
c.row_factory = sqlite3.Row
for name, prompt in PROMPTS.items():
    session = c.execute('''SELECT s.id,s.model,s.started_at,s.ended_at,s.end_reason,
        s.message_count,s.tool_call_count,s.input_tokens,s.output_tokens,s.api_call_count
        FROM sessions s JOIN messages m ON m.session_id=s.id
        WHERE m.role='user' AND m.content=? ORDER BY s.started_at DESC LIMIT 1''', (prompt,)).fetchone()
    if session is None:
        continue
    messages = [dict(r) for r in c.execute('''SELECT role,content,tool_name,tool_calls,timestamp,finish_reason
        FROM messages WHERE session_id=? ORDER BY id''', (session['id'],))]
    Path(f'/out/{name}-transcript.json').write_text(json.dumps({'prompt':prompt,'session':dict(session),'messages':messages}, indent=2))
    print(name, session['id'], len(messages), 'messages')
