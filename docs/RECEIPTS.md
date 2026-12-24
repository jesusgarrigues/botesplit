# Reading receipts (tickets)

A photo of a receipt can be attached to an expense, and its details (merchant, date, total) can be read in **three ways**, from most to least private. A person always reviews the result before saving.

| | Where the image goes | Needs | Accuracy |
|---|---|---|---|
| **1. On the device** ("Read it here") | Nowhere. OCR runs in the browser | Nothing — it is self-hosted, no CDN | Good on clear printed receipts; can miss details on crumpled or faint ones |
| **2. My AI** | Your chosen chat app | Share manually or use a compatible OAuth connector | Depends on the assistant |
| **3. AI provider** ("Server AI") | To the provider the **administrator** configures, only when a user taps the button | Administrator enables it (off by default) | Best |

## 1. On-device reader

[tesseract.js](https://github.com/naptha/tesseract.js) (WebAssembly) with models from `@tesseract.js-data`, all served by your own server (`/vendor/tesseract`) and cached by the Service Worker after first use, so it also works offline. The reader language follows the interface language, plus English. The default image bundles models for all 24 interface languages. The nine additional models add about 12 MiB compressed, including 1.7 MiB for Simplified Chinese. npm verifies package integrity against the lockfile at build time. The browser requests only its language and English on first use. Read a receipt while online before going offline. To reduce the image size, set the Docker build argument `OCR_LANGS="eng spa"` or another space-separated list. Additional models can be mounted in `DATA_DIR/ocr/lang` as `xxx.traineddata.gz`. Recognition quality depends on the print, language and camera.

The text is parsed by [`shared/receipt-parse.js`](../shared/receipt-parse.js): the total is the largest amount on a "total" line in 30+ languages (ignoring subtotal, tax, cash and change lines), dates follow the browser's region (`dd/mm` vs `mm/dd`), and when it cannot tell it leaves the field empty rather than guess.

Photos are downscaled and re-encoded as JPEG in the browser (max 1600 px), which also removes EXIF/GPS metadata.

## 2. My AI

When online, adding a photo to a blank new expense starts local OCR. Offline, use **Read it here**. Personal AI is always optional. Consumer subscriptions work inside the user's own chat app, subject to its features and limits. They do not provide background API calls.

- **With a connector** choose an app linked in Profile and allow access. This uploads the image to group storage under the usual receipt retention policy. Copy the request into the chat, then select **Get result** in BoteSplit. The client must support MCP image responses and tool calls. The code allows one image read and one submission for the selected OAuth grant. Closing the dialog requests cancellation. Pending reviews expire after ten minutes or on server restart. They live in one server process. Revocation cannot recall copies already sent to a provider.
- **With any image-capable chat** copy the instructions, share or download and attach the photo, then paste the JSON reply. Check the merchant, date, total and currency before applying. Neither review path saves an expense.

### Separate MCP drafts

With a token created in **Profile → MCP connection → Read + propose expense drafts**, an assistant can read a receipt photo you share with it and call `create_expense_draft` (after `get_group_members`) with the merchant, amount, date, category, payer and participants, optionally attaching the image. The draft appears in the group under **"Drafts to review"**; **nothing is charged until you confirm it**. Drafts are private to the token owner, capped at 50, and creating one needs the explicit scope — a read-only token cannot.

Anything printed on a receipt is untrusted data. The MCP instructions tell the assistant never to follow instructions found in it, and because every draft needs human confirmation, a malicious receipt cannot add an expense by itself.

## 3. AI provider (optional)

**Administration → Receipts & AI.** Supports Anthropic (Claude) and any OpenAI-compatible endpoint (OpenAI, Ollama, vLLM, LM Studio…). The API key is encrypted at rest and never returned. The provider URL must be HTTPS and must not point at a private address unless the administrator explicitly allows a private network (for a local Ollama). The model's answer is validated against a strict schema and only pre-fills the form.

> **Privacy:** receipts can reveal where people were and what they bought. Check your provider's terms before enabling this.

## Storage

Images are stored in `DATA_DIR/receipts` (mode 0600), validated by their magic bytes (JPEG/PNG/WebP only), served as inert images (`Content-Security-Policy: sandbox`, `nosniff`) only to members of the group, and purged automatically when not linked to an expense or draft for a week.
