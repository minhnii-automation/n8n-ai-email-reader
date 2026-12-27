# n8n AI email reader: quote emails to CRM, asks when unsure

![A messy email on the left, the checked draft reply on the right](images/cover.png)

People ask for a price in every possible way. Someone has to read the email, copy the details into the CRM, notice what is missing and write back.

Here an AI copies out the details, and plain code checks each one against the email. The request lands in Airtable, and a reply is waiting in Gmail, with the right questions if something is missing. **Nothing is sent by itself: a person reads every draft and presses send.**

**Built with:** n8n, Claude Haiku 5.5, Gmail, Airtable and Discord for alerts.

## Results

| Test | Result |
| --- | --- |
| 294 made-up emails, from tidy to messy | **289** handled the right way |
| Amounts stated in those emails | **325 of 326** copied right, one left empty, none wrong |
| Emails that try to give the AI orders | **25 of 26** caught |
| 4,804 pretend emails while steps failed at random | **0** lost |
| First live run with real Gmail, Airtable and AI | 8 test emails in **33 seconds** |
| AI cost at list price, December 2026 | about **40 US cents** for 1,000 emails |

[All tests, how they were done and what went wrong](TEST-RESULTS.md)

## How it works

```mermaid
flowchart TB
  A[New email] --> B[AI copies the details]
  B --> C[Code checks them<br>against the email]
  C -->|quote request| D[(Airtable<br>customer and request)]
  D --> E[Draft reply in Gmail]
  C -->|not a quote| F[Label: Not a quote]
  C -->|tricky or not sure| G[Label: Needs a person]
  B & D & E -. a step fails .-> H[Needs a person<br>and one Discord message]
```

- **No proof, no fact.** A name, amount, place or date that is not in the email is thrown away. What is needed for a price is asked for in the draft.
- **When in doubt, a person.** Tricks, unclear emails and details that are only in an attachment go to a person, without an automatic draft.
- **No email is lost.** If a step fails, a person gets that email and you get a Discord message.
- **No double rows.** One conversation is one request, one email address is one customer.
- **What you typed stays.** An email only fills empty cells of a customer. Once you change the status of a request, its row is not touched.

![The inbox workflow in n8n](images/inbox-workflow.png)

## Good to know

- This is a demo to build on. Before it handles real orders, try it with your own emails.
- The code proves that a fact is in the email, not that the AI understood it. It can still mix up two amounts or take an old one, so read the draft and the row before you send.
- Replies are in English. Attachments are not opened.
- The email text is sent to the AI provider.
- There is also a HubSpot version, tested only with a pretend HubSpot so far.

[The full list of limits](TEST-RESULTS.md#limits)

## What is in here

| Folder | What it is |
| --- | --- |
| [`GUIDE.md`](GUIDE.md) | Set up, everyday use, test, change, undo |
| [`workflows`](workflows) | 4 n8n workflows: alert, read, set up, inbox. In `hubspot`: the last two for HubSpot |
| [`src`](src) | The two pieces of code, with 198 small tests |
| [`tests`](tests) | The 294 emails, the answers, the scorer and the break-it tests |
| [`TEST-RESULTS.md`](TEST-RESULTS.md) | All results and all limits |

There are no keys or passwords in these files.
