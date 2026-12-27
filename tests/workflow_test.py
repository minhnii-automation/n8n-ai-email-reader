"""Runs the real inbox workflow on a local n8n against a pretend mailbox and a pretend Airtable, and breaks every step.

Set N8N_BIN to the n8n launcher, then: python tests/workflow_test.py
For the HubSpot version, set CRM=hubspot first.
What is replaced in the copy under test: the triggers become webhooks, the Gmail steps and the AI step talk to the
pretend services below, and the wait between tries is short. The requests to the CRM, the order, the loop, the switch
and all error handling are the real ones.
"""
import hashlib, json, os, re, shutil, socket, subprocess, sys, tempfile, threading, time, urllib.error, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

FLOWS = Path(__file__).resolve().parent.parent / "workflows"
KEY = "Bearer test-key"
HUBSPOT = os.environ.get("CRM") == "hubspot"
CRM = "HubSpot" if HUBSPOT else "Airtable"
BASE = "/v0/appYOURBASEID"


class World:
    def __init__(self):
        # Both CRMs are kept in the same words. contacts: by email address, deals: by conversation (rows in Airtable)
        self.mails, self.contacts, self.deals, self.links, self.drafts, self.labels = [], {}, {}, set(), [], {}
        self.alerts, self.calls, self.broken, self.n = [], [], {}, 100
        self.empty = {}  # empty[(step, who)] = the answer of a CRM that says yes and saves nothing
        self.lies = {}  # lies[(step, who)] = changes the answer after saving
        self.met = set()  # Airtable: customers who were saved once for this email, so the next time is Fill the empty cells

    def mail(self, mid, outcome="ready", thread=None, date="2026-12-26T01:00:00.000Z", sender=None, **kw):
        sender = f"{mid}@example.com" if sender is None else sender
        reply_to = {"replyTo": {"value": [{"address": kw.pop("reply_to")}]}} if "reply_to" in kw else {}
        self.mails.append({"id": mid, "threadId": thread or mid, **({"date": date} if date else {}), "subject": kw.pop("subject", f"Boxes {mid}"),
                           "text": kw.pop("text", "hello"), "html": kw.pop("html", False), "headers": kw.pop("headers", {}), "from": {"value": [{"address": sender, "name": "x"}]} if sender else None, **reply_to,
                           "_ai": {"outcome": outcome, "contact_name": "Dana van Reed", "first_name": "Dana", "last_name": "van Reed", "company": "Reed & Co",
                                   "summary": "- boxes: 300", "reply": "Hi Dana,\n\nThanks", "from_email": sender, **kw}})

    def fails(self, step, who):
        """broken[(step, who)] = how many times to fail, or 999 for always"""
        left = self.broken.get((step, who), 0)
        if left:
            self.broken[(step, who)] = left - 1
        return bool(left)


W = World()


class Services(BaseHTTPRequestHandler):
    lock = threading.Lock()

    def log_message(self, *a):
        pass

    def answer(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_any(self):
        path = urlparse(self.path).path
        raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        body = json.loads(raw) if raw else {}
        with self.lock:
            W.calls.append((path, body))
            self.answer(*self.serve(path, body))

    do_GET = do_POST = do_PUT = do_PATCH = handle_any

    def serve(self, path, b):
        if path == "/mail":  # newest first, like Gmail
            if W.fails("mailbox", "all"):
                return 500, {"error": "mailbox down"}
            waiting = [m for m in W.mails if m["id"] not in W.labels]
            return 200, sorted(waiting, key=lambda m: m.get("date", ""), reverse=True)
        if path == "/still-waiting":
            if W.fails("mailbox", "all"):
                return 500, {"error": "mailbox down"}
            return 200, [{"id": m["id"], "Subject": m["subject"], "From": "a@example.com"} for m in W.mails if m["id"] not in W.labels][:1]
        if path == "/read":
            if W.fails("read", b["id"]):
                return 500, {"error": "reader down"}
            m = next(m for m in W.mails if m["id"] == b["id"])
            W.met.clear()
            return 200, {**m["_ai"], "id": m["id"], "subject": b["subject"], "from_email": b.get("from_email")}
        if path == "/draft":
            if W.fails("draft", b["threadId"]):
                return 500, {"error": "gmail"}
            W.drafts.append(b)
            return 200, {"id": f"r{len(W.drafts)}", "message": {"id": "d", "threadId": b["threadId"]}}
        if path == "/label":
            if W.fails("label", b["messageId"]) or W.fails("label", b["label"]):
                return 500, {"error": "gmail"}
            W.labels.setdefault(b["messageId"], []).append(b["label"])
            return 200, {"id": b["messageId"]}
        if path == "/discord":
            W.alerts.append(b)
            return 200, {}
        if self.headers.get("Authorization") != KEY:
            return 401, {"error": "no key"}
        return self.hubspot(path, b) if HUBSPOT else self.airtable(path, b)

    def airtable(self, path, b):
        """Answers as the real Airtable did on 26 December 2026: columns that are not sent stay, capitals count, a wrong value saves nothing."""
        no = lambda kind: (422, {"error": {"type": kind}})
        down = lambda step, who: W.broken.get("code", 500) if W.fails(step, who) else 0
        row = lambda r, names: {"id": r["id"], "fields": {column: r[k] for column, k in names.items() if r.get(k)}}
        people = {"Email": "email", "Name": "name", "Company": "company", "Phone": "phone"}
        requests = {"Request": "name", "Status": "stage", "Details": "details", "Customer": "customer", "Conversation": "thread"}
        if (self.command, path) == ("GET", f"{BASE}/Requests"):
            asked = re.fullmatch(r"\{Conversation\} = '([^']+)'", parse_qs(urlparse(self.path).query)["filterByFormula"][0])
            if not asked:
                return no("INVALID_FILTER_BY_FORMULA")
            if code := down("find", asked[1]):
                return code, {}
            if ("find", asked[1]) in W.empty:
                return 200, W.empty[("find", asked[1])]
            return 200, {"records": [row(W.deals[asked[1]], requests)] if asked[1] in W.deals else []}
        if self.command != "PATCH" or path not in (f"{BASE}/Customers", f"{BASE}/Requests"):
            return 404, {"error": "NOT_FOUND"}
        is_person = path.endswith("Customers")
        table, names, key = (W.contacts, people, "Email") if is_person else (W.deals, requests, "Conversation")
        records = b.get("records") or [{}]
        fields = records[0].get("fields") or {}
        one, who = records[0].get("id"), fields.get(key)
        if one:  # a change by id, the way it was before 27 December
            who = next((w for w, r in table.items() if r["id"] == one), None)
        if b.get("performUpsert") != (None if one else {"fieldsToMergeOn": [key]}) or len(records) != 1 or not who or not fields:
            return no("INVALID_REQUEST")
        step = "deal" if not is_person else "fill" if one or who in W.met else "contact"
        if code := down(step, who):
            return code, {}
        if step == "contact":
            W.met.add(who)
        if (step, who) in W.empty:
            return 200, W.empty[(step, who)]
        if set(fields) - set(names):
            return no("UNKNOWN_FIELD_NAME")
        if fields.get("Status", "New") not in ("New", "Price sent", "Won", "Lost"):
            return no("INVALID_MULTIPLE_CHOICE_OPTIONS")
        linked = fields.get("Customer", [])
        if not set(linked) <= {c["id"] for c in W.contacts.values()}:
            return no("ROW_DOES_NOT_EXIST")
        if who not in table:
            W.n += 1
            table[who] = {"id": f"rec{W.n}", "saves": 0}
        table[who].update({names[k]: v for k, v in fields.items()})
        table[who]["saves"] += 1
        if linked:
            W.links = {l for l in W.links if l[0] != who} | {(who, e) for e, c in W.contacts.items() if c["id"] in linked}
        answer = {"records": [row(table[who], names)]}
        return 200, W.lies[(step, who)](answer) if (step, who) in W.lies else answer

    def hubspot(self, path, b):
        if m := re.fullmatch(r"/crm/objects/2026-09/deal/([^/]*)/associations/default/contact/([^/]*)", path):
            deal = next((t for t, d in W.deals.items() if d["id"] == m[1]), None)
            person = next((e for e, c in W.contacts.items() if c["id"] == m[2]), None)
            if not deal or not person:
                return 404, {"category": "OBJECT_NOT_FOUND"}
            if W.fails("link", deal):
                return 500, {}
            W.links.add((deal, person))
            return 200, {"status": "COMPLETE", "results": []}
        if m := re.fullmatch(r"/crm/objects/2026-09/contacts/batch/(read|create|update|upsert)", path):
            return self.contact(m[1], b, b["inputs"][0])
        m = re.fullmatch(r"/crm/objects/2026-09/0-3/batch/(upsert|update)", path)
        if not m:
            return 404, {"category": "NO_SUCH_URL"}
        table, step, i = W.deals, "deal", b["inputs"][0]
        key, props = i.get("id"), i["properties"]
        if i["idProperty"] != "quote_thread_id" or len(b["inputs"]) != 1:
            return 400, {"category": "VALIDATION_ERROR"}
        if W.fails(step, key):
            return W.broken.get("code", 500), {"category": "RATE_LIMITS"}
        if (step, key) in W.empty:
            return 200, W.empty[(step, key)]
        new = key not in table
        if new and m[1] == "update":
            return 207, {"status": "COMPLETE", "results": [], **W.broken.get("no deal", {})}  # HubSpot does not document the rest
        if new and not (props.get("dealname") and props.get("dealstage") and props.get("pipeline")):
            return 400, {"category": "VALIDATION_ERROR"}
        if new:
            W.n += 1
            table[key] = {"id": str(W.n), "saves": 0}
        table[key].update({{"dealname": "name", "dealstage": "stage", "description": "details"}.get(k, k): v for k, v in props.items()})
        table[key]["saves"] += 1
        return 200, {"status": "COMPLETE", "results": [{"id": table[key]["id"], "new": new, "properties": props}]}

    def contact(self, what, b, i):
        """As strict as HubSpot's guide: a person is updated by record id, and saving only a part by email is not supported."""
        by_id = {c["id"]: c for c in W.contacts.values()}
        email = i.get("id") if what == "read" else i["properties"].get("email")
        if W.fails("find" if what == "read" else "contact", email):
            return W.broken.get("code", 500), {"category": "RATE_LIMITS"}
        if what == "read":
            if b.get("idProperty") != "email" or "email" not in b.get("properties", []):
                return 400, {"category": "VALIDATION_ERROR"}
            # an address that a person used earlier also finds that person
            c = W.contacts.get(email) or next((c for c in W.contacts.values() if email in c.get("more", [])), None)
            if c:
                return 200, {"status": "COMPLETE", "results": [{"id": c["id"], "properties": {k: self.shown(c).get(k) for k in b["properties"]}}]}
            return W.broken.get("no contact", (207, {"status": "COMPLETE", "results": [], "numErrors": 1, "errors": [{"category": "OBJECT_NOT_FOUND"}]}))
        if ("contact", email) in W.empty:
            return 201, W.empty[("contact", email)]
        if what == "upsert" or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]+", email or "") or (what == "update") != ("id" in i):
            return 400, {"category": "VALIDATION_ERROR"}
        if what == "update":
            by_id[i["id"]].update(self.person(i["properties"]))
            by_id[i["id"]]["saves"] += 1
            return 200, {"status": "COMPLETE", "results": [{"id": i["id"]}]}
        if email in W.contacts:
            return 409, {"category": "CONFLICT"}
        W.n += 1
        W.contacts[email] = {"id": str(W.n), "saves": 1, **self.person(i["properties"])}
        return 201, {"status": "COMPLETE", "results": [{"id": str(W.n)}]}

    def person(self, props):
        name = " ".join(props[k] for k in ("firstname", "lastname") if k in props)
        return {k: v for k, v in {**props, "name": name}.items() if v and k not in ("firstname", "lastname")}

    def shown(self, c):
        first, _, last = c.get("name", "").partition(" ")
        return {**c, "firstname": first, "lastname": last}


def pretend_services():
    """Always the same few ports, so that the ready folder below fits again. Windows would let two tests share one port and mix them up."""
    ThreadingHTTPServer.allow_reuse_address = os.name != "nt"
    for p in range(18431, 18435):
        try:
            return ThreadingHTTPServer(("127.0.0.1", p), Services)
        except OSError:
            pass
    sys.exit("ports 18431 to 18434 are all in use")


def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def http(name, url, base, body=None, method="POST"):
    p = {"method": method, "url": url, "options": {"timeout": 15000}}
    if body:
        p |= {"sendBody": True, "contentType": "json", "specifyBody": "keypair",
              "bodyParameters": {"parameters": [{"name": k, "value": v} for k, v in body.items()]}}
    return {**base, "name": name, "type": "n8n-nodes-base.httpRequest", "typeVersion": 4.2, "parameters": p}


def button(node, path):
    return {**node, "type": "n8n-nodes-base.webhook", "typeVersion": 2, "webhookId": path,
            "parameters": {"path": path, "httpMethod": "POST", "responseMode": "lastNode", "options": {}}}


def under_test(mock):
    alert = json.loads((FLOWS / "1-tell-me-when-it-breaks.json").read_text(encoding="utf-8"))
    alert["id"], searches = "alert00000000001", []
    for i, n in enumerate(alert["nodes"]):
        if n["name"] == "Every morning":
            alert["nodes"][i] = button(n, "morning")
        elif n["name"] == "Is an email still waiting?":
            searches.append(n["parameters"]["filters"]["q"].replace(" older_than:1d", ""))
            alert["nodes"][i] = {**http(n["name"], f"{mock}/still-waiting", n, method="GET"), "waitBetweenTries": 50}
        elif n["name"] == "Send an alert":
            n["credentials"] = {"discordWebhookApi": {"id": "discord0000000001", "name": "Discord"}}
    w = json.loads((FLOWS / ("hubspot" if HUBSPOT else ".") / "4-quote-emails-to-crm.json").read_text(encoding="utf-8"))
    w["id"], w["settings"]["errorWorkflow"] = "inbox00000000001", alert["id"]
    nodes = []
    for n in w["nodes"]:
        p, name = n["parameters"], n["name"]
        if name == "New email":
            continue
        if name == "Every 3 hours":
            n = button(n, "run")
        elif name == "Find emails not done yet":
            searches.append(p["filters"]["q"])
            n = http(name, f"{mock}/mail", n, method="GET")
        elif name == "Read the email":
            assert "workflowInputs" not in p, "n8n empties this mapping when the file is imported in the editor"
            p["workflowId"]["value"] = "reader0000000001"
            p["workflowInputs"] = {"mappingMode": "defineBelow", "value": {}, "matchingColumns": [], "schema": [],
                                   "attemptToConvertTypes": False, "convertFieldsToString": True}  # the editor adds this when you select a workflow
        elif name == "Write a draft reply":
            n = http(name, f"{mock}/draft", n, {"subject": p["subject"], "message": p["message"], **p["options"]})
        elif name.startswith("Label: "):
            n = http(name, f"{mock}/label", n, {"messageId": p["messageId"], "label": name[7:]})
        elif n["type"].endswith("httpRequest"):
            p["url"] = p["url"].replace("https://api.hubapi.com" if HUBSPOT else "https://api.airtable.com", mock)
            assert mock in p["url"]
            kind = p["nodeCredentialType"]
            n["credentials"] = {kind: {"id": f"{kind:0<16}"[:16], "name": CRM}}
        if "waitBetweenTries" in n:
            n["waitBetweenTries"] = 50
        nodes.append(n)
    reader = json.loads((FLOWS / "2-read-quote-emails.json").read_text(encoding="utf-8"))
    start = next(n for n in reader["nodes"] if n["name"] == "Emails to read")  # the real start, then a pretend AI
    fields = {k: f"={{{{ $json.{k} }}}}" for k in ("id", "from_email", "subject", "body", "later_email")}
    reader |= {"id": "reader0000000001", "nodes": [start, http("Pretend AI", f"{mock}/read", {"id": "ai", "position": [200, 0]}, fields)],
               "connections": {start["name"]: {"main": [[{"node": "Pretend AI", "type": "main", "index": 0}]]}}}
    assert searches[0] == searches[1], "both workflows must search for the same emails"
    w["nodes"] = nodes
    w["connections"].pop("New email")
    w.pop("nodeGroups", None)
    return alert, reader, w


def main():
    n8n, begin = os.environ["N8N_BIN"], time.time()
    server = pretend_services()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    mock = f"http://127.0.0.1:{server.server_port}"
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        tmp, web = Path(tmp), port()
        env = {**os.environ, "N8N_USER_FOLDER": str(tmp), "N8N_PORT": str(web), "N8N_LISTEN_ADDRESS": "127.0.0.1",
               "N8N_RUNNERS_BROKER_PORT": str(port()), "N8N_ENCRYPTION_KEY": "test-only", "N8N_DIAGNOSTICS_ENABLED": "false",
               "N8N_VERSION_NOTIFICATIONS_ENABLED": "false", "N8N_TEMPLATES_ENABLED": "false"}

        def cli(*a):
            r = subprocess.run([n8n, *a], env=env, capture_output=True, text=True, encoding="utf-8", errors="replace")
            if r.returncode:
                sys.exit(f"n8n {a}:\n{r.stdout[-2500:]}{r.stderr[-1500:]}")

        (tmp / "wf").mkdir()
        for w in under_test(mock):
            (tmp / "wf" / f"{w['id']}.json").write_text(json.dumps({**w, "active": False}), encoding="utf-8")
        (tmp / "creds.json").write_text(json.dumps([
            {"id": "hubspotAppToken0", "name": "HubSpot", "type": "hubspotAppToken", "data": {"appToken": "test-key"}},
            {"id": "airtableTokenApi", "name": "Airtable", "type": "airtableTokenApi", "data": {"accessToken": "test-key"}},
            {"id": "discord0000000001", "name": "Discord", "type": "discordWebhookApi", "data": {"webhookUri": f"{mock}/discord"}},
            {"id": "claude0000000001", "name": "Claude", "type": "anthropicApi", "data": {"apiKey": "test-key", "url": mock}},  # for ai_test.py
        ]), encoding="utf-8")
        # Importing is slow, so the ready folder is kept for the next run of the same workflows on the same n8n.
        made_from = hashlib.sha256("".join([n8n, *(json.dumps(w) for w in under_test(mock))]).encode()).hexdigest()[:12]
        ready = Path(tempfile.gettempdir()) / f"n8n-quote-test-{made_from}"
        if not ready.exists():
            cli("import:credentials", f"--input={tmp / 'creds.json'}")
            cli("import:workflow", "--separate", f"--input={tmp / 'wf'}")
            cli("publish:workflow", "--id=alert00000000001")
            cli("publish:workflow", "--id=reader0000000001")
            cli("publish:workflow", "--id=inbox00000000001")
            shutil.copytree(tmp / ".n8n", ready)
        else:
            shutil.copytree(ready, tmp / ".n8n")
        log = open(tmp / "log.txt", "w+", encoding="utf-8")
        proc = subprocess.Popen([n8n, "start"], env=env, stdout=log, stderr=subprocess.STDOUT)

        def run(path="run"):
            req = urllib.request.Request(f"http://127.0.0.1:{web}/webhook/{path}", b"{}", {"Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=300) as r:
                    return r.status
            except urllib.error.HTTPError as e:
                # n8n answers 500 with this text when a run is fine but the mailbox was empty
                return 200 if b"No item to return" in e.read() else e.code
        try:
            end = time.time() + 180
            while time.time() < end:
                try:
                    if run() == 200 and W.calls:  # while n8n starts it answers 200 too, but does not ask the mailbox
                        break
                except OSError:
                    pass
                time.sleep(1)
            else:
                log.seek(0)
                sys.exit("n8n did not start:\n" + log.read()[-3000:])
            print(f"n8n is up after {time.time() - begin:.0f}s")
            sys.exit(checks(run))
        finally:
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)] if os.name == "nt" else ["kill", str(proc.pid)], capture_output=True)
            proc.wait()
            log.close()


def checks(run):
    global W
    failed, only = [], sys.argv[1:]

    def case(name, setup, expect, runs=1, codes=(200,), path="run"):
        global W
        if only and not any(o in name for o in only):
            return
        W, begin = World(), time.time()
        setup(W)
        got = [run(path) for _ in range(runs)]
        time.sleep(0.5 if 500 in codes else 0)
        try:
            problems = [t for t, ok in expect(W).items() if not ok]
        except (KeyError, IndexError) as e:
            problems = [f"missing: {e!r}"]
        if got[-1] not in codes:
            problems.append(f"answer {got}")
        print("ok  " if not problems else "FAIL", f"{time.time() - begin:4.1f}s", name, problems or "")
        failed.extend(problems)

    draft, person, other, broke = ["Draft ready"], ["Needs a person"], ["Not a quote"], ["A step failed"]
    told = lambda w: len(w.alerts) == 1 and "example.com" not in json.dumps(w.alerts)
    deal = lambda w, t: w.deals.get(t, {})

    def mixed(w):
        w.mail("d", "person"); w.mail("c", "not_a_quote"); w.mail("a", "ready"); w.mail("b", "ask")  # none of them may end the loop
    case("each kind of email ends in the right place", mixed, lambda w: {
        "labels": w.labels == {"a": draft, "b": draft, "c": other, "d": person},
        "contacts and deals only for quote requests": set(w.contacts) == {"a@example.com", "b@example.com"} and set(w.deals) == {"a", "b"},
        "linked": w.links == {("a", "a@example.com"), ("b", "b@example.com")},
        "name": w.contacts["a@example.com"]["name"] == "Dana van Reed", "stage": deal(w, "a")["stage"] == ("appointmentscheduled" if HUBSPOT else "New"),
        "deal": deal(w, "a")["name"] == "Reed & Co: Boxes a" and deal(w, "a")["details"] == "Ready for a price\n- boxes: 300",
        "waiting deal": deal(w, "b")["details"].startswith("Waiting for an answer from the customer\n"),
        "draft": w.drafts[0] == {"subject": "Re: Boxes a", "message": "Hi Dana,\n\nThanks", "sendTo": "a@example.com", "replyTo": "quotes@example.com", "threadId": "a"},
        "two drafts": len(w.drafts) == 2})
    case("running again does nothing twice", mixed, lambda w: {
        "drafts": len(w.drafts) == 2, "saves": all(d["saves"] == 1 for d in w.deals.values()), "labels": all(len(x) == 1 for x in w.labels.values())}, runs=3)
    case("empty mailbox", lambda w: None, lambda w: {"nothing": not w.labels and not w.drafts})

    by_email = ("find", "contact") if HUBSPOT else ("contact",)
    for step in ("read", "find", "contact", "deal", *(["link"] if HUBSPOT else []), "draft"):
        def setup(w, step=step):
            for m in "abc":
                w.mail(m)
            w.broken[(step, "b@example.com" if step in by_email else "b")] = 999
        case(f"{step} is down for one email", setup, lambda w, step=step: {
            "that email is marked": w.labels.get("b") == broke, "one alert": told(w), "no deal without a contact": step not in by_email or "b" not in w.deals, "no draft for it": [d["threadId"] for d in w.drafts] == ["a", "c"],
            "the others are finished in two runs": w.labels.get("a") == draft and w.labels.get("c") == draft}, runs=2)

        def setup(w, step=step):
            for m in "abc":
                w.mail(m)
            for m in "ac":
                w.broken[(step, f"{m}@example.com" if step in by_email else m)] = 2
        if step != "read":
            case(f"{step} fails twice and then works", setup, lambda w: {
                "all finished": w.labels == {"a": draft, "b": draft, "c": draft}, "one draft each": len(w.drafts) == 3, "one deal each": len(w.deals) == 3})

    for step in ("contact", "deal"):
        for answer in ({}, {"results" if HUBSPOT else "records": []}):
            def setup(w, step=step, answer=answer):
                for m in "abc":
                    w.mail(m)
                w.empty[(step, "b@example.com" if step == "contact" else "b")] = answer
            case(f"{CRM} says yes to {step} and saves nothing, answer {json.dumps(answer)}", setup, lambda w: {
                "that email is marked": w.labels.get("b") == broke, "one alert": told(w), "no draft for it": [d["threadId"] for d in w.drafts] == ["a", "c"],
                "the others are finished in two runs": w.labels.get("a") == draft and w.labels.get("c") == draft}, runs=2)

    def limits(w):
        w.mail("a"); w.broken[("contact", "a@example.com")] = 2; w.broken["code"] = 429
    case(f"{CRM} says too many requests", limits, lambda w: {"finished": w.labels == {"a": draft}})

    def later(w):
        w.mail("t1", date="2026-12-26T01:00:00.000Z", sender="leo@example.com", subject="Tape")
        w.mail("t2", thread="t1", date="2026-12-26T01:05:00.000Z", sender="leo@example.com", subject="Re: Tape", summary="- boxes: 400", company=None)
    case("two emails of one conversation waiting together", later, lambda w: {
        "one deal, newest facts": len(w.deals) == 1 and deal(w, "t1")["details"].endswith("400"), "name kept": deal(w, "t1")["name"] == "Reed & Co: Tape",
        "company kept": w.contacts["leo@example.com"]["company"] == "Reed & Co", "both done": w.labels == {"t1": draft, "t2": draft},
        "the reader knows which one came later": [b["later_email"] in (True, "true") for p, b in w.calls if p == "/read"] == [False, True],
        "one Re:": [d["subject"] for d in w.drafts] == ["Re: Tape", "Re: Tape"]})

    if HUBSPOT:
        def moved(w):
            w.mail("t2", thread="t1", summary="- boxes: 400", sender="leo@example.com")
            w.contacts["ann@example.com"] = {"id": "8", "saves": 1, "email": "ann@example.com"}
            w.deals["t1"] = {"id": "7", "saves": 1, "stage": "Price sent", "name": "Leo", "details": "old", "customer": ["8"]}
            w.links.add(("t1", "ann@example.com"))
        case("a later email never moves the deal back", moved, lambda w: {
            "stage and name": (deal(w, "t1")["stage"], deal(w, "t1")["name"]) == ("Price sent", "Leo"), "updated": deal(w, "t1")["details"].endswith("400"), "done": w.labels == {"t2": draft},
            "both people are linked": w.links == {("t1", "ann@example.com"), ("t1", "leo@example.com")}})

    def known(w, mine):
        w.mail("a", sender="dana@example.com")
        w.contacts["dana@example.com"] = {"id": "7", "saves": 0, "email": "dana@example.com", "phone": "555-0100", **mine}
    for what, mine, then in (("name and company typed by a person", {"name": "D. Reed", "company": "Reed Ltd"}, {"name": "D. Reed", "company": "Reed Ltd"}),
                             ("only a name", {"name": "D. Reed"}, {"name": "D. Reed", "company": "Reed & Co"}),
                             ("only a first name", {"name": "Dee"}, {"name": "Dee", "company": "Reed & Co"}),
                             ("only a company", {"company": "Reed Ltd"}, {"name": "Dana van Reed", "company": "Reed Ltd"})):
        case(f"a customer who is already in {CRM}, with {what}", lambda w, m=mine: known(w, m), lambda w, then=then: {
            "what was there stays, empty cells are filled": w.contacts["dana@example.com"].items() >= {**then, "phone": "555-0100"}.items(),
            "nobody twice": len(w.contacts) == 1, "linked": w.links == {("a", "dana@example.com")}, "done": w.labels == {"a": draft}})
    if HUBSPOT:
        only_hubspot(case, draft, person, broke, told)
    else:
        only_airtable(case, draft, person, broke, told)

    odd = 'Café "50%" {{ $json.id }} \\ <b>100</b> 🎁\' ${1}'
    case("odd characters arrive unchanged", lambda w: w.mail("a", subject=odd, company=odd, summary=odd, reply=odd), lambda w: {
        "deal": deal(w, "a").get("name") == f"{odd}: {odd}", "company": w.contacts["a@example.com"]["company"] == odd,
        "draft": w.drafts and w.drafts[0]["message"] == odd and w.drafts[0]["subject"] == f"Re: {odd}"})
    case("no name, no company, no subject", lambda w: w.mail("a", subject="", company=None, contact_name=None, first_name=None, last_name=None), lambda w: {
        "deal name": deal(w, "a").get("name") == "a@example.com: Quote request", "done": w.labels == {"a": draft}})
    def by_html(w):
        w.mail("a", text=None, html="<p>300 boxes</p><img src='cid:logo'>")
        w.mail("b", text="Box 10200", html="<table><tr><td>Box 10</td><td>200</td></tr></table>", headers={"content-type": "Content-Type: text/html"})
        w.mail("c", text=None)
    case("emails made of HTML are read as text", by_html, lambda w: {
        "text": {b["id"]: b["body"] for p, b in w.calls if p == "/read"} == {"a": "300 boxes", "b": "Box 10 | 200 |", "c": ""}})
    case("no sender address", lambda w: w.mail("a", "person", sender=""), lambda w: {"person": w.labels == {"a": person}, "nothing saved": not w.deals and not w.drafts,
        "empty, not missing": [b["from_email"] for p, b in w.calls if p == "/read"] == [""]})
    case("an email without a date", lambda w: w.mail("a", date=None), lambda w: {"done": w.labels == {"a": draft}, "no alert": not w.alerts})
    case("a website form with the customer in Reply-To", lambda w: w.mail("a", sender="form@example.com", reply_to="ann@example.com"), lambda w: {
        "contact": list(w.contacts) == ["ann@example.com"], "the draft goes to the customer": [d["sendTo"] for d in w.drafts] == ["ann@example.com"]})
    for who in ("AI", CRM):
        def down(w, who=who):
            for m in "abc":
                w.mail(m, "failed" if who == "AI" else "ready")
                if who == CRM:
                    w.broken |= {("find", f"{m}@example.com" if HUBSPOT else m): 999, ("deal", m): 999}
        case(f"{who} is down for every email", down, lambda w: {
            "one email marked, the others wait": w.labels == {"a": broke}, "one alert": told(w), "nothing saved": not w.contacts and not w.deals and not w.drafts}, codes=(500,))
    case("nothing failed, so nobody is disturbed", mixed, lambda w: {"no alert": not w.alerts, "all marked": len(w.labels) == 4})

    for label, kind in {"Draft ready": "ready", "Not a quote": "not_a_quote"}.items():
        def nolabel(w, label=label, kind=kind):
            for m, k in {"a": kind, "b": "person", "c": "ready" if label == "Not a quote" else "not_a_quote"}.items():
                w.mail(m, k)
            w.broken[("label", label)] = 999
        case(f"the label {label} is gone", nolabel, lambda w: {
            "a person gets the email, the others are finished": set(w.labels) == {"a", "b", "c"} and w.labels["a"] == broke and w.labels["b"] == person and w.labels["c"] in (draft, other),
            "one draft": len(w.drafts) == 1, "one alert": told(w)}, runs=3)
    def noperson(w):
        for i, (m, k) in enumerate({"a": "person", "b": "ready", "c": "person", "d": "not_a_quote"}.items()):
            w.mail(m, k, date=f"2026-12-26T0{i}:00:00.000Z")
        w.broken[("label", "Needs a person")] = 999
    case("the label Needs a person is gone", noperson, lambda w: {
        "the emails behind it are finished": w.labels == {"b": draft, "d": other}, "one draft": len(w.drafts) == 1,
        "one alert for each run": len(w.alerts) == 2 and all("label" in json.dumps(a) for a in w.alerts), "no customer data": "example.com" not in json.dumps(w.alerts)}, runs=2, codes=(500,))
    case("one email cannot get the label Needs a person, the next run does it", lambda w: (noperson(w), w.broken.update({("label", "Needs a person"): 3})), lambda w: {
        "all finished": w.labels == {"a": person, "b": draft, "c": person, "d": other}, "one alert": told(w)}, runs=2)
    case("every label fails, the next run finishes the email", lambda w: (w.mail("a"), w.broken.update({("label", "a"): 6})), lambda w: {
        "done": w.labels == {"a": draft}, "one deal, one contact": len(w.deals) == len(w.contacts) == 1, "two drafts, as the README says": len(w.drafts) == 2,
        "alert": told(w) and "Label: A step failed" in json.dumps(w.alerts)}, runs=2)
    case("the mailbox is down", lambda w: (w.mail("a"), w.broken.update({("mailbox", "all"): 3})), lambda w: {
        "alert": len(w.alerts) == 1 and "Find emails not done yet" in json.dumps(w.alerts), "nothing marked": not w.labels}, codes=(500,))
    case("in the morning, an email is still waiting", lambda w: [w.mail(m) for m in "abc"], lambda w: {
        "one alert, no customer details": told(w) and "waiting for more than a day" in json.dumps(w.alerts) and "Boxes" not in json.dumps(w.alerts)}, path="morning")
    case("in the morning, nothing is waiting", lambda w: None, lambda w: {"no alert": not w.alerts}, path="morning")
    case("in the morning, the mailbox is down", lambda w: w.broken.update({("mailbox", "all"): 3}), lambda w: {
        "alert": len(w.alerts) == 1 and "Is an email still waiting?" in json.dumps(w.alerts)}, codes=(500,), path="morning")
    case("twenty emails at once", lambda w: [w.mail(f"m{i}") for i in range(20)], lambda w: {"all finished": len(w.labels) == 20 == len(w.deals) == len(w.drafts)})
    print("\nFAILED" if failed else "\nall checks passed")
    return 1 if failed else 0


def only_airtable(case, draft, person, broke, told):
    def three(w, change):
        for m in "abc":
            w.mail(m)
        w.contacts["other@example.com"] = {"id": "rec8", "saves": 0, "email": "other@example.com"}
        change(w)
    stranger = {"id": "rec8", "fields": {"Email": "other@example.com"}}
    ours = {"id": "rec9", "fields": {"Conversation": "b", "Customer": ["rec103"], "Status": "New"}}  # rec103: customer b, after customer a and request a
    left_alone = lambda w: w.contacts["other@example.com"] == {"id": "rec8", "saves": 0, "email": "other@example.com"} and all(who != "other@example.com" for _, who in w.links)
    stopped = lambda w: {"a person gets it": w.labels.get("b") == broke, "message": told(w), "no draft for it": [d["threadId"] for d in w.drafts] == ["a", "c"], "the other customer is left alone": left_alone(w),
                         "the others are finished in two runs": w.labels.get("a") == draft and w.labels.get("c") == draft}
    change_id = lambda a: {"records": [{**a["records"][0], "id": "rec8"}]}
    # what Airtable answers, how, and whether the request must be there afterwards
    for what, change, saved in (
        ("contact with the right address and a wrong id", lambda w: w.lies.update({("contact", "b@example.com"): change_id}), False),
        ("contact with one row too many", lambda w: w.lies.update({("contact", "b@example.com"): lambda a: {"records": [*a["records"], stranger]}}), False),
        ("deal without an id, and saves nothing", lambda w: w.empty.update({("deal", "b"): {"records": [{"fields": ours["fields"]}]}}), False),
        ("deal with a customer too many, and saves nothing", lambda w: w.empty.update({("deal", "b"): {"records": [{**ours, "fields": {**ours["fields"], "Customer": ["rec8", "rec103"]}}]}}), False),
        ("deal with the customer as text, and saves nothing", lambda w: w.empty.update({("deal", "b"): {"records": [{**ours, "fields": {**ours["fields"], "Customer": "rec103"}}]}}), False),
        ("deal without a customer", lambda w: w.lies.update({("deal", "b"): lambda a: {"records": [{**ours, "fields": {"Conversation": "b"}}]}}), True),
        ("deal with one row too many, and saves nothing", lambda w: w.empty.update({("deal", "b"): {"records": [ours, {"id": "rec5", "fields": {"Conversation": "x"}}]}}), False),
        ("fill with {}", lambda w: w.empty.update({("fill", "b@example.com"): {}}), True),
        ("fill with no rows", lambda w: w.empty.update({("fill", "b@example.com"): {"records": []}}), True),
        ("fill with a row without columns", lambda w: w.empty.update({("fill", "b@example.com"): {"records": [{"id": "rec103"}]}}), True),
        ("fill with the row of somebody else", lambda w: w.empty.update({("fill", "b@example.com"): {"records": [{**stranger, "fields": {**stranger["fields"], "Name": "Sam Hill", "Company": "Hill Ltd"}}]}}), True),
        ("fill without the name", lambda w: w.empty.update({("fill", "b@example.com"): {"records": [{"id": "rec103", "fields": {"Email": "b@example.com", "Company": "Reed & Co"}}]}}), True),
        ("fill without the company", lambda w: w.empty.update({("fill", "b@example.com"): {"records": [{"id": "rec103", "fields": {"Email": "b@example.com", "Name": "Dana van Reed"}}]}}), True),
        ("fill with an error", lambda w: w.broken.update({("fill", "b@example.com"): 999}), True),
    ):
        case(f"Airtable answers {what}", lambda w, c=change: three(w, c), lambda w, s=saved: {**stopped(w), "the request": ("b" in w.deals) == s and (not s or ("b", "b@example.com") in w.links)}, runs=2)
    case("Airtable fails twice at fill and then works", lambda w: three(w, lambda w: w.broken.update({("fill", "b@example.com"): 2})), lambda w: {
        "all finished": w.labels == {"a": draft, "b": draft, "c": draft}, "name": w.contacts["b@example.com"]["name"] == "Dana van Reed", "no alert": not w.alerts})
    case("known limit: Airtable gives the same wrong id twice", lambda w: three(w, lambda w: w.lies.update({(s, "b@example.com"): change_id for s in ("contact", "fill")})), lambda w: {
        "the other customer is not changed": w.contacts["other@example.com"] == {"id": "rec8", "saves": 0, "email": "other@example.com"}, "the name is in the right row": w.contacts["b@example.com"]["name"] == "Dana van Reed"})
    def capitals(w):
        w.mail("a", sender="Dana@Example.com")
        w.mail("b", sender="dana@example.com")
    other = {"id": "rec9", "fields": {"Email": "other@example.com", "Conversation": "other", "Customer": ["rec8"], "Status": "New"}}
    for step in ("find", "contact", "deal"):
        def setup(w, step=step):
            for m in "abc":
                w.mail(m)
            w.contacts["other@example.com"] = {"id": "rec8", "saves": 0, "email": "other@example.com"}
            row = {**other, "id": "rec8"} if step == "contact" else other
            w.empty[(step, "b@example.com" if step == "contact" else "b")] = {"records": [row]}
        case(f"Airtable answers {step} with the row of somebody else", setup, lambda w, step=step: {
            "a person gets it": w.labels.get("b") == (person if step == "find" else broke), "message": not w.alerts if step == "find" else told(w), "no draft for it": [d["threadId"] for d in w.drafts] == ["a", "c"],
            "the other customer is left alone": w.contacts["other@example.com"] == {"id": "rec8", "saves": 0, "email": "other@example.com"} and all(who != "other@example.com" for _, who in w.links),
            "the others are finished in two runs": w.labels.get("a") == draft and w.labels.get("c") == draft}, runs=2)
    def not_ours(w):
        w.mail("a"); w.mail("b", sender="a@example.com")
        w.empty[("deal", "b")] = {"records": [{"id": "rec9", "fields": {"Conversation": "a", "Customer": ["rec101"], "Status": "New"}}]}
    case("Airtable answers deal with another conversation of the same customer", not_ours, lambda w: {
        "the customer is the one in the answer": w.contacts["a@example.com"]["id"] == "rec101", "a person gets it": w.labels == {"a": draft, "b": broke}, "message": told(w), "no draft for it": [d["threadId"] for d in w.drafts] == ["a"]}, runs=2)
    case("the same address with and without capitals", capitals, lambda w: {
        "one customer": list(w.contacts) == ["dana@example.com"], "the draft goes to the address as written": {d["sendTo"] for d in w.drafts} == {"Dana@Example.com", "dana@example.com"}})
    case("a later email without a row goes to a person", lambda w: w.mail("t2", thread="t1"), lambda w: {
        "person": w.labels == {"t2": person}, "nothing saved": not w.deals and not w.contacts, "no draft": not w.drafts, "no alert": not w.alerts})

    def row(w, status, **mail):
        w.mail("t2" if mail else "t1", thread="t1", sender="leo@example.com", summary="- boxes: 400", **mail)
        w.contacts["ann@example.com"] = {"id": "8", "saves": 1, "email": "ann@example.com"}
        w.deals["t1"] = {"id": "7", "saves": 1, "thread": "t1", "stage": status, "name": "My own name", "details": "old", "customer": ["8"]}
        w.links.add(("t1", "ann@example.com"))
    both = {("t1", "ann@example.com"), ("t1", "leo@example.com")}
    case("a later email updates a request that is still New", lambda w: row(w, "New", subject="Re: Tape"), lambda w: {
        "status and name stay": (w.deals["t1"]["stage"], w.deals["t1"]["name"]) == ("New", "My own name"), "new facts": w.deals["t1"]["details"].endswith("400"),
        "both people are linked": w.links == both, "done": w.labels == {"t2": draft},
        # somebody may change them in Airtable at the very moment of saving
        "status and name are not even sent": [set(b["records"][0]["fields"]) for p, b in w.calls if p == f"{BASE}/Requests" and b] == [{"Conversation", "Details", "Customer"}]})
    case("reading a first email again updates a request that is still New", lambda w: row(w, "New"), lambda w: {
        "status and name stay": (w.deals["t1"]["stage"], w.deals["t1"]["name"]) == ("New", "My own name"), "new facts": w.deals["t1"]["details"].endswith("400"), "done": w.labels == {"t1": draft}})
    for status in ("Price sent", "Won", "Lost", "On hold", None):
        for mail, what in (({"subject": "Re: Tape"}, "a later email"), ({}, "a first email read again")):
            case(f"{what} never changes a request with the status {status}", lambda w, s=status, m=mail: row(w, s, **m), lambda w, s=status, m=mail: {
                "row untouched": w.deals["t1"] == {"id": "7", "saves": 1, "thread": "t1", "stage": s, "name": "My own name", "details": "old", "customer": ["8"]},
                "customers untouched": list(w.contacts) == ["ann@example.com"], "a person gets it": w.labels == {("t2" if m else "t1"): person},
                "no draft": not w.drafts, "no alert": not w.alerts})


def only_hubspot(case, draft, person, broke, told):
    def known(w):
        w.mail("b", sender="old@example.com", first_name=None, last_name=None, company=None)
        w.contacts["new@example.com"] = {"id": "8", "saves": 0, "email": "new@example.com", "name": "Kim", "more": ["old@example.com"]}
    case("a customer who wrote from an earlier address", known, lambda w: {
        "nothing changed": w.contacts["new@example.com"].items() >= {"email": "new@example.com", "name": "Kim"}.items(),
        "nobody twice": len(w.contacts) == 1, "linked": w.links == {("b", "new@example.com")}, "done": w.labels == {"b": draft}})
    case("HubSpot says in another way that the customer is new", lambda w: (w.mail("a"), w.broken.update({"no contact": (200, {"status": "COMPLETE", "results": []})})), lambda w: {
        "saved": list(w.contacts) == ["a@example.com"], "done": w.labels == {"a": draft}})
    case("HubSpot gives an answer without a list", lambda w: (w.mail("a"), w.broken.update({"no contact": (200, {})})), lambda w: {
        "marked": w.labels == {"a": broke}, "one alert": told(w), "nothing saved": not w.contacts and not w.deals and not w.drafts}, codes=(500,))
    for shape, more in {"nothing more": {}, "not found": {"numErrors": 1, "errors": [{"category": "OBJECT_NOT_FOUND"}]}}.items():
        case(f"a later email without a deal goes to a person ({shape})", lambda w: (w.mail("t2", thread="t1"), w.broken.update({"no deal": more})), lambda w: {
            "person": w.labels == {"t2": person}, "no half deal": not w.deals, "no draft": not w.drafts, "no alert": not w.alerts})
    case("a later email that HubSpot refuses is a failure", lambda w: (w.mail("t2", thread="t1"), w.broken.update({"no deal": {"errors": [{"category": "VALIDATION_ERROR"}]}})), lambda w: {
        "marked": w.labels == {"t2": broke}, "one alert": told(w), "no draft": not w.drafts}, codes=(500,))


if __name__ == "__main__":
    main()
