"""Weeks of pretend mail while the mailbox, the AI, Airtable, the drafts and the labels fail at random.

Set N8N_BIN to the n8n launcher, then: python tests/random_test.py 1 2 3   (one series of 120 runs per number, about 1 minute each)
A step can fail for one call, for many runs in a row, or do its work and then lose the answer.
"""
import collections, random, sys, time

import workflow_test as t

SERIES = [int(a) for a in sys.argv[1:]] or [1]
CALM = {"fail": 0, "lose": 0, "down": None}
WEATHER = 4 * [CALM] + 2 * [{**CALM, "fail": .05, "lose": .02}, {**CALM, "fail": .35, "lose": .1}, {**CALM, "lose": .3}] \
    + 2 * [{**CALM, "down": step} for step in ("/mail", "/read", "/crm", "/draft", "/label")]  # 20 kinds, 6 runs each
END = {"ready": "Draft ready", "ask": "Draft ready", "not_a_quote": "Not a quote", "person": "Needs a person"}
dice, now, services, unsure = random.Random(), dict(CALM), t.Services.serve, set()


def serve(self, path, body):
    if path == "/discord":
        return services(self, path, body)
    step = path if path in ("/mail", "/read", "/draft", "/label") else "/crm"
    if now["down"] == step or dice.random() < now["fail"]:
        return 500, {"error": "down"}
    code, answer = services(self, path, body)
    if step == "/mail":
        return code, answer[:20]  # one run reads 20 emails
    if dice.random() < now["lose"]:
        if step == "/label":
            unsure.add(body["messageId"])
        return 500, {"error": "the answer got lost"}
    return code, answer


def series(run, seed, runs=120):
    dice.seed(seed)
    unsure.clear()
    t.W, mails, threads, silent, spoiled, failed_runs = t.World(), {}, [], 0, 0, 0
    w, weather = t.W, dice.sample(WEATHER, len(WEATHER))
    given_up = lambda: sum("A step failed" in v for v in w.labels.values())
    waiting = lambda: [m for m in mails if m not in w.labels]
    for r in range(runs + 60):
        if r >= runs:
            if not waiting():
                break
            now.update(CALM)
        elif r % 6 == 0:
            now.update(weather[r // 6])
        for _ in range(dice.choice([0, 1, 1, 2, 3, 8]) if r < runs else 0):
            mid = f"m{len(mails) + 1}"
            is_later = bool(threads) and dice.random() < .35
            thread, sender = dice.choice(threads) if is_later else (mid, f"c{dice.randrange(40)}@example.com")
            threads += [] if is_later else [(mid, sender)]
            outcome = dice.choices(list(END), [40, 30, 20, 10])[0]
            mails[mid] = (outcome, thread, is_later, sender)
            w.mail(mid, outcome, thread, time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(1798250000 + 60 * len(mails))), sender, reply=f"reply {mid}")
        told, before = len(w.alerts), given_up()
        if run() != 200 or given_up() > before:  # both need a message, and neither may happen while everything works
            failed_runs += 1
            spoiled += now == CALM
            end = time.time() + 5
            while len(w.alerts) == told and time.time() < end:
                time.sleep(.05)
            silent += len(w.alerts) == told
    time.sleep(.5)
    extra = len(w.alerts) + silent - failed_runs  # more than one message for one failed run
    drafts = collections.Counter(d["message"].split()[-1] for d in w.drafts)
    wrong = []
    for mid, (outcome, thread, is_later, sender) in mails.items():
        label = set(w.labels.get(mid, []))
        # A later email without a deal goes to a person. That is right: the first email had failed.
        fine = label in ({END[outcome]}, {"A step failed"}) or (is_later and END[outcome] == "Draft ready" and label == {"Needs a person"})
        # Gmail had added the label, but its answer got lost: the email gets Needs a person as well.
        fine = fine or (mid in unsure and label == {END[outcome], "A step failed"})
        if not fine or (label == {"Draft ready"} and not (drafts[mid] and (thread, sender) in w.links)) or (outcome in ("not_a_quote", "person") and drafts[mid]):
            wrong.append((mid, outcome, label))
    good = not (wrong or silent or spoiled or extra)
    print("ok  " if good else "FAIL", f"series {seed}: {len(mails)} emails, {len(waiting())} lost, {len(wrong)} with a wrong end {wrong[:3] or ''},",
          f"{len(w.alerts)} failed runs with a message, {silent} without, {extra} messages too many, {spoiled} failures without a cause, {given_up()} emails given to a person after a failure, {sum(n > 1 for n in drafts.values())} with more than one draft, {sum(len(set(v)) > 1 for v in w.labels.values())} with two labels", flush=True)
    return not good


def checks(run):
    failed = sum([series(run, s) for s in SERIES])
    print("\nall checks passed" if not failed else f"\n{failed} FAILED")
    return 1 if failed else 0


t.checks, t.Services.serve = checks, serve
if __name__ == "__main__":
    t.main()
