# Publish طيارك to GitHub

GitHub account connected in this chat: `Imtoord`.

1. Open https://github.com/new
2. Repository name: `tayarak`
3. Visibility: **Private**. Do not initialize with a README/gitignore/license (starter includes these).
4. Click **Create repository**.
5. Return to ChatGPT and say **"عملت الريبو tayarak"**; the assistant can then use the connected GitHub app to write to that repository if write permissions are still available.

Alternatively, upload manually via `git` from the unzipped project:

```bash
git init
git add .
git commit -m "chore: initialize Tayarak Codex starter"
git branch -M main
git remote add origin https://github.com/Imtoord/tayarak.git
git push -u origin main
```

**Never commit `.env`, API keys, credentials, or real customer/merchant/rider data.**

Then open `PROMPTS.md` and give the first Phase 1 task to Codex.
