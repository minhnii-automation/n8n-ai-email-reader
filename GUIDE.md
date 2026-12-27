# Guide: set up, use, test, change, undo

## Set up (first time)

**You need:** n8n (made and tested with 2.50.20), a Gmail mailbox, an AI key (Anthropic, or n8n's own credits), an Airtable account (the free plan is enough to start), and a Discord channel with a webhook link for alerts. If you run n8n yourself, Gmail also needs your own Google OAuth app. On n8n Cloud, signing in is enough.

**1. Airtable.** Make an empty base. Its id is in the address bar and starts with `app`: `airtable.com/app.../...`. Copy that part, up to the next `/`. Then open [airtable.com/create/tokens](https://airtable.com/create/tokens) and make a token:
- Scopes: `data.records:read`, `data.records:write`, `schema.bases:read` and `schema.bases:write`. The last two are only for `3-set-up`, you can take them away afterwards.
- Access: only this one base.
- If you give the token an end date, note it: after that day every request goes to a person until you make a new one.

**2. Credentials in n8n.**

| Name | Type | Value |
| --- | --- | --- |
| Gmail account | Gmail OAuth2 | sign in with Google |
| Airtable | Airtable Personal Access Token API | the token from step 1 |
| Anthropic | Anthropic | your API key |
| Discord alerts | Discord Webhook | the Discord webhook link |

**3. Import the four files from `workflows`, in order.** Make a new workflow, open the menu **...** next to its name, then **Import > From file**. If n8n asks "Importing this from an AI tool?", press **Skip**. A red triangle marks every step that still needs something, mostly your credential.

| Workflow | Also do this |
| --- | --- |
| `1-tell-me-when-it-breaks` | In *Is an email still waiting?*, replace `quotes@example.com` with your address. Then publish it |
| `2-read-quote-emails` | Your AI credential goes in *Claude*, the small step below *AI copies the details*. Then publish it |
| `3-set-up` | First replace `appYOURBASEID` with your base id in the two *Make the ... table* steps. Then press **Execute** once. It makes three Gmail labels and the tables *Customers* and *Requests*. Look in Gmail and in Airtable: all of them must be there. If it stops halfway, delete the table *Customers* if it is there, and run it again. The labels that already exist then give an error that you can ignore |
| `4-quote-emails-to-crm` | See step 4 |

**4. In `4-quote-emails-to-crm`:**
- First open the two groups, *Collect new emails* and *Save in Airtable*, with the arrow on each. The steps inside need credentials too.
- Replace `appYOURBASEID` with your base id in four steps: *Find the request*, *Save the customer*, *Fill the empty cells* and *Save the request*.
- Replace `quotes@example.com` with your address in three steps: *New email*, *Find emails not done yet* and *Write a draft reply*.
- In *Read the email*, select the workflow *Read quote emails*.
- In the four *Label* steps, select the Gmail label. Do not rename the labels, the search uses their names.
  - *Label: Draft ready* gets *Quotes/Draft ready*.
  - *Label: Not a quote* gets *Quotes/Not a quote*.
  - *Label: Needs a person* and *Label: A step failed* both get *Quotes/Needs a person*.
- Open the menu **...** next to the workflow's name, then **Settings**. Select *Tell me when it breaks* as the error workflow. Switch on **Timeout Workflow** and set 4 minutes and 40 seconds, because n8n does not take this over from the file. Then save.

**5. Old emails.** The first runs also read the emails of the last 7 days, also those you have already answered. To start with new emails only, put one of the three labels on the old ones now, before step 6.

**6. Check.** Send one email **from another mailbox** to your address (your own emails are skipped). Write in the text, not only in the subject: "Can you quote 300 boxes to Leeds?" At the bottom, press the arrow next to **Execute**, choose *Every 3 hours* and press it. You should see one customer, one request, one draft that asks for the date, and the label *Quotes/Draft ready*. Press it again: nothing new. Then test the alarm: open `1-tell-me-when-it-breaks`, press the arrow next to **Execute**, choose *From A run stopped* and press it. A message about an "Example Workflow" must arrive in Discord. This checks the Discord link, not whether the error workflow is selected in step 4, so look there once more. Then publish `4-quote-emails-to-crm`.

## What it does with an email

- **The AI only reads.** It says what kind of email it is and copies out the words. It may not calculate or guess, and code decides what happens next.
- **No proof, no fact.** A name, amount, place or date that is not in the email, word for word, is thrown away. What is needed for a price is asked for. If an amount seems to belong to another product in the list, a person gets the email.
- **Table cells stay apart.** n8n alone turned a table row "size 10, 200 pieces" into "10200" and left some HTML emails empty. One small step repairs that first.
- **When in doubt, a person.** The workflow looks for orders to the AI (it caught 25 of 26), details that are only in an attachment, requests passed on by a colleague and messages from no-reply addresses. Those get no automatic draft.
- **No email is lost.** Every email ends with one of three labels. One without a label is picked up again in the next runs, for up to 7 days. If a step fails, a person gets that email, you get one message, and the others wait for the next run.
- **No double rows.** One conversation is one request, one email address is one customer. Airtable gets the number of the conversation each time and updates the row that has it.
- **What you typed stays.** In *Customers*, an email only fills a *Name* or *Company* that is still empty. *Phone* is never written. While a request is *New*, a later email updates its details and leaves the status and name alone. Once you change the status, later emails go to a person and the row is not touched.

## Every day

| Label | What it means | What you do |
| --- | --- | --- |
| Quotes/Draft ready | Customer and request are in Airtable, a reply is waiting | Read the draft, change it if you like, send it |
| Quotes/Needs a person | Not clear, very long, details only in an attachment, passed on by a colleague, a no-reply address, half a story, a later email for a request whose status is no longer *New*, or a step failed | Read and answer the email yourself |
| Quotes/Not a quote | Invoice question, newsletter, job application and so on | Look through it now and then |

- **To do one email again,** remove the labels of **all** emails of that conversation that you want counted, because the last one read wins. They are read in the next run (oldest first). This makes a new draft for each email, so delete the old ones. While the row is *New*, Airtable is updated and its status stays; once the status was changed, the email goes to *Needs a person* instead.
- **When it runs:** when a new email arrives (checked every 5 minutes), and every 3 hours for anything left over. An email that arrives in the first minutes after you publish can wait for the next email or for the 3-hourly run.
- **Two labels on one email?** Gmail had added the first one, but its answer never reached n8n. The draft is there. Treat it as *Needs a person*.
- **Two drafts for one customer?** That happens when the customer wrote twice, or when Gmail took the draft but none of the labels. Send the newer one and delete the other.
- **Discord says it needs a look:** open the link in the message.
  - It stopped at *A step failed*: one email could not be finished. It has the label *Needs a person*. The usual causes are an AI account without credit, a changed or expired key, Airtable being down or its monthly limit being used up, or the same customer standing in Airtable twice. Repair the cause, then answer it yourself, or remove the labels of **all** emails of that conversation that you want counted (because the last one read wins). The emails after it wait for the next run. If Airtable or the AI is down for hours, each run stops like this at one more email. When it works again, remove the labels from the emails of those hours (including all emails of any conversation you want counted) and they are read again. If an email that looks fine keeps ending here, look at *Label: Draft ready* and *Label: Not a quote*: perhaps the label was deleted, or none is selected in the step.
  - It stopped at *A label is missing* or *Label: A step failed*: the label *Needs a person* was deleted, or none is selected. Make it again in Gmail and select it in both steps. Until then, the emails that need it are read again in every run, which also costs a little AI credit.
  - It stopped anywhere else: the usual cause is an expired Gmail login. Sign in again in n8n.
- **Discord says an email has been waiting for more than a day:** something went wrong without an error. Check that all workflows are published and look at the last runs. Emails without a label are read again, up to 7 days back.

## What it costs to run

An ordinary email used about 1,800 tokens in and 400 out (measured on three emails). At the list price of Claude Haiku 5.5 on 26 December 2026, that is about 40 US cents for 1,000 emails. Long emails cost more. n8n counts one execution for each run, not for each email.

## Test it yourself

```
node --test src/                                                     # the code, and what the workflows may do
node tests/score.mjs tests/exam-c.json tests/results/exam-c.json   # score saved answers
node tests/odd_emails.mjs 2000 1                                     # make up odd emails, right and with swapped amounts
python tests/workflow_test.py                                        # break every step
python tests/ai_test.py                                              # let the AI go wrong in 10 ways
python tests/random_test.py 1 2 3 4 5 6 7 8                          # let steps fail at random
```

The last three need Python 3.12 and a local n8n. Set `N8N_BIN` to the n8n launcher first. They use pretend services only and leave your real n8n alone.

**Test with your own emails.** Take 30 real ones, take out the names, write down the right answer for each in the same form as `tests/practice.json`, and score them. That tells you more than my made-up emails.

## Change it

- **Other questions or products:** the list of facts is in *AI copies the details* (workflow 2). The questions and the text of the reply are in *Check and decide*. `src/check.js` holds the same code with its tests, and `src/plain-text.js` the code of *Make plain text*. Change both places, but keep the last lines in the n8n step: they hand the result on and are not in the file. Run the tests again, then publish.
- **Another AI model:** replace the step *Claude*. Score it again, the numbers in `TEST-RESULTS.md` are for Claude Haiku 5.5 only.
- **More columns in Airtable:** add as many as you like. The workflow only writes to *Email*, *Name*, *Company*, *Request*, *Status*, *Details*, *Customer* and *Conversation*. Do not rename those, and keep the choice *New* in *Status*.
- **HubSpot:** see below.
- **Another CRM:** replace *Find the request*, *Save the customer*, *Fill the empty cells* and *Save the request*, and change the questions in *Is everything saved?* to what your CRM answers. Keep two rules: save by a fixed id so nothing doubles, and send failures to *Label: A step failed*.

## The HubSpot version

`workflows/hubspot` holds `3-set-up` and `4-quote-emails-to-crm` for HubSpot. They passed the tests with a pretend HubSpot and **have never run with a real account**, so try them with made-up emails first. Use them in place of the two Airtable files. What is different:
- **Key:** in HubSpot, open **Development > Keys > Service keys** and press **Create service key** (you need to be a super admin or have developer access). Rights: read and write for `crm.objects.contacts` and `crm.objects.deals`, and write for `crm.schemas.deals`, which is only for `3-set-up`. In n8n, make a credential of the type *HubSpot Service Key*. HubSpot's page does not say which plans include Service Keys, so check that first.
- **Set up:** `3-set-up` makes the labels and one HubSpot field, *Quote email conversation*. There is no base id.
- **Pipeline:** *Save the deal* puts new deals in the first stage of HubSpot's standard sales pipeline. For another one, find `dealstage: 'appointmentscheduled', pipeline: 'default'` in its JSON and replace both values with the internal IDs from HubSpot.
- **Later emails** still update the deal in HubSpot, also when it is won. A name or company that is already there stays.
- **Reading an email again** puts its deal back to the first stage if it is the first email of the conversation.
- **Tests:** put `CRM=hubspot` in front of the last three commands above (in PowerShell: `$env:CRM='hubspot'`).

## Limits worth knowing

- **Airtable's free plan:** 1,000 API calls a month for the whole workspace and 1,000 rows in a base. One saved email takes 4 calls, so about 250 a month. Rows do not reset: a request from a new customer takes two rows, so the base is full after about 500 of them. Other emails take none.
- **A busy base:** Airtable allows 5 calls a second for a base and then wants a pause of 30 seconds. This workflow alone stays below that. If other tools use the same base heavily, an email can end at *A step failed*.
- **Website forms:** set the form to put the customer's address in Reply-To. Then the draft goes to the customer. Without it, requests from addresses such as noreply@ or wordpress@ go to a person. With any other address, the draft is written to the form itself, so look at the address before you send.
- Emails in the spam folder are not read.
- One run reads the 20 newest waiting emails. The others wait for the next run, 3 hours at most. If more than 20 wait at once, for example after a long break, an older email of a conversation can be read after a newer one. The request then shows the older facts, so read the whole conversation before you send. Emails older than 7 days are not read.
- n8n cuts off a run after 280 seconds (the time limit from step 4) and sends no message about it, for example when the AI does not answer at all, or keeps saying that it needs another minute. Nothing is lost, the next run tries again, and the check at 9:15 in the morning tells you if an email is still waiting after a day.
- Two runs at the same time are rare (a run ends within 280 seconds). If it happens, an email can get two drafts. It should still get only one row: four saves at the same moment made one row in my test with the real Airtable.
- **A new request inside an old conversation:** while the row is *New*, the newest facts replace the old ones. After that, a person gets the email: write the new request in Airtable yourself.
- **Heavy emails:** n8n loads one email after the other, attachments included, and then drops the attachments. An email of 25 MB, the most Gmail accepts, needed 140 to 240 MB of extra memory for a moment (measured on my computer, not on n8n Cloud). If your n8n has less to spare, add `smaller:10M` to the search in *Find emails not done yet*. The morning message then tells you about the bigger ones.
- `to:` finds emails that name your address in To or Cc. If your address only gets forwarded or Bcc copies, use `deliveredto:` instead in *New email*, *Find emails not done yet* and *Is an email still waiting?*.
- Customer emails are kept in n8n's execution history for as long as your n8n settings say.

## Pause and undo

- **Pause:** unpublish `4-quote-emails-to-crm`. Emails wait in Gmail. Before you start again, put a label on the ones you answered yourself, or they get a draft too. After more than 7 days, raise `newer_than:7d` once so that nothing is skipped. Unpublish `1-tell-me-when-it-breaks` too if you do not want its morning message.
- **Undo:** unpublish all four workflows, delete the three labels, and delete the token in Airtable. The tables and drafts stay until you delete them.
