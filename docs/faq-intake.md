# FAQ intake from real questions

The help page answers the questions applicants actually ask. This is how a
question from an email or a contact form becomes an answer without copying
someone's case into the repository.

## Intake

1. Redact the message: remove the name, email, application number, passport
   number and any free text that identifies a person or a case.
2. Record only the question, the date and the channel in a JSON file:

   ```json
   [
     { "question": "Where do I find my application number?", "date": "2026-12-05", "channel": "email" }
   ]
   ```

3. Group and draft:

   ```bash
   node tools/ops/faq-intake.mjs --input questions.json --write
   ```

   The draft lands in `docs/faq-drafts.md`, grouped by theme.

4. For each draft, verify the answer against the current official file, link
   the data page or the source, and add it to the relevant `/help` section.

## Rules

- A question is not a case. Never publish a name, number, email or a
  combination that identifies one person.
- Do not publish an answer the data cannot support. "The file does not say" is
  a valid answer.
- If a question reveals a data bug, use the correction ledger instead of the
  FAQ.
- Delete the redacted intake file after the draft is reviewed; the draft keeps
  the question date, not the sender.
