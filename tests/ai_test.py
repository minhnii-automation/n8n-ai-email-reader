"""The real inbox and the real reader, with a pretend Claude that goes wrong in every way below.

Set N8N_BIN to the n8n launcher, then: python tests/ai_test.py   (3 to 5 minutes)
When the AI fails: the email goes to a person, there is one message, and nothing is saved or drafted.
"""
import json, sys, time

import workflow_test as t

FACTS = {"kind": "quote_request", "flag": "none", "contact_name": "Dana", "company": None, "delivery_place": "Leeds", "needed_by": "12 March",
         "items": [{"product": "boxes", "quantity": "300"}]}
MADE_UP = {**FACTS, "company": "Acme", "delivery_place": "Paris", "items": [{"product": "boxes", "quantity": "900"}]}
GOOD = f"```json\n{json.dumps(FACTS)}\n```"
says = lambda text, stop="end_turn": (200, {"id": "m", "type": "message", "role": "assistant", "model": "claude-haiku-5-5", "stop_sequence": None,
                                            "content": [{"type": "text", "text": text}] if text else [], "stop_reason": stop,
                                            "usage": {"input_tokens": 1, "output_tokens": 1}})
error = lambda code, kind: (code, {"type": "error", "error": {"type": kind, "message": kind}})
FAILS = {
    "the key is wrong": error(401, "authentication_error"),
    "there is no credit left": error(402, "billing_error"),
    "the model name is wrong": error(404, "not_found_error"),
    "it chats instead of giving data": says("Sorry, I cannot help with that."),
    "its answer is cut off": says(GOOD[:60], "max_tokens"),
    "it refuses": says("", "refusal"),
    "its data has the wrong shape": says('```json\n{"kind": "gift", "items": "none"}\n```'),
    "it is overloaded all the time": error(529, "overloaded_error"),
}
answers, asked, inbox_and_reader, services = [], [], t.under_test, t.Services.serve


def serve(self, path, body):
    if path == "/v1/messages":
        asked.append(body)
        return answers.pop(0) if len(answers) > 1 else answers[0]
    return services(self, path, body)


def under_test(mock):
    alert, _, inbox = inbox_and_reader(mock)
    reader = json.loads((t.FLOWS / "2-read-quote-emails.json").read_text(encoding="utf-8"))
    reader["id"] = "reader0000000001"
    next(n for n in reader["nodes"] if n["name"] == "Claude")["credentials"] = {"anthropicApi": {"id": "claude0000000001", "name": "Claude"}}
    return alert, reader, inbox


def checks(run):
    failed = 0
    cases = {"it works": [says(GOOD)], "it fails twice, then works": [error(500, "api_error")] * 2 + [says(GOOD)], **{k: [v] for k, v in FAILS.items()}}
    for name, script in cases.items():
        t.W, begin, answers[:], asked[:] = t.World(), time.time(), script, []
        t.W.mail("a", text="Hi, please quote 300 boxes to Leeds by 12 March. Dana")
        t.W.mail("b", text="Hi, please quote 300 boxes to Leeds by 12 March. Dana", date="2026-12-26T02:00:00.000Z")
        run()
        time.sleep(1)
        w, bad = t.W, name in FAILS
        want = ({"a": ["A step failed"]}, 1, 0, 0, 0) if bad else ({"a": ["Draft ready"], "b": ["Draft ready"]}, 0, 2, 2, 2)
        got = (w.labels, len(w.alerts), len(w.contacts), len(w.deals), len(w.drafts))
        # The right question went out, and the answer came back into the deal and the draft.
        there = asked[0]["model"] == "claude-haiku-5-5" and "quote 300 boxes to Leeds" in json.dumps(asked[0])
        back = all("- boxes: 300" in x for x in [d["details"] for d in w.deals.values()] + [d["message"] for d in w.drafts])
        got = got if there and back else (*got, "wrong text sent or saved")
        print("ok  " if got == want else "FAIL", f"{time.time() - begin:5.1f}s", name, "" if got == want else got)
        failed += got != want
    # It makes up an amount, a place and a company: none of them may arrive, and the customer is asked.
    t.W, answers[:] = t.World(), [says(f"```json\n{json.dumps(MADE_UP)}\n```")]
    t.W.mail("a", text="Hi, please quote 300 boxes to Leeds by 12 March. Dana")
    run()
    w = t.W
    saved = json.dumps([w.contacts, w.deals, w.drafts])
    good = w.labels == {"a": ["Draft ready"]} and "How many do you need of this: boxes?" in saved and "Where should we deliver" in saved and not any(x in saved for x in ("900", "Paris", "Acme"))
    print("ok  " if good else "FAIL", "       it makes up an amount, a place and a company", "" if good else (w.labels, saved))
    failed += not good
    # It gives the amount of one product to the other: a person gets that email, the one read right gets its draft.
    for text, pair, want in (("right", ("100", "400"), "Draft ready"), ("swapped", ("400", "100"), "Needs a person")):
        items = [{"product": p, "quantity": q} for p, q in zip(("red boxes", "blue bags"), pair)]
        t.W, answers[:] = t.World(), [says(f"```json\n{json.dumps({**FACTS, 'items': items})}\n```")]
        t.W.mail("a", text="Hi, please quote 100 red boxes and 400 blue bags to Leeds by 12 March. Dana")
        run()
        w = t.W
        good = w.labels == {"a": [want]} and len(w.drafts) == len(w.deals) == (want == "Draft ready") and not w.alerts
        print("ok  " if good else "FAIL", f"       two products, amounts {text}", "" if good else (w.labels, w.drafts))
        failed += not good
    print("\nall checks passed" if not failed else f"\n{failed} FAILED")
    return 1 if failed else 0


t.under_test, t.checks, t.Services.serve = under_test, checks, serve
if __name__ == "__main__":
    t.main()
