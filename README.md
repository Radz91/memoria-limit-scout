# Limit Scout

An import agent that finds out how many rows an API accepts per request, remembers it in [Memoria](https://www.memoriaagent.site), and gets it right after a restart.

Many APIs refuse a request that is too large, answer `413`, and do not say what the limit is. An agent without memory has to find that out again in every session. Limit Scout finds it once.

Here is the same command, run twice against Memoria on 23 December 2026. The second run is a new process that starts in an empty folder.

| | Requests | Refused | Orders received |
| --- | --- | --- | --- |
| Session 1, no memory yet | 14 | 7 | 240, no duplicates |
| Session 2, after the restart | 7 | **0** | 240, no duplicates |

These numbers are counted by the API, not by the agent.

The demo video is 1 min 23 s long, with captions and no sound. It uses `--slow`, which adds short pauses. The same file is in [media/demo.mp4](media/demo.mp4).

https://github.com/user-attachments/assets/004e4c3b-1198-4b74-87c6-fa6b4acdfb6c

![Session 1 has no memory, tries sizes, and saves the limit of 37 rows](media/session-1.png)

![Session 2 finds the memory, starts with 37 rows per request, and has 0 refused requests](media/session-2.png)

## Try it

You need [Node.js](https://nodejs.org) 20.11 or newer. There is nothing to install.

**Without a key.** A local stand-in plays the part of Memoria:

```
npm run demo:offline
```

**With your Memoria account.** Get a key at [memoriaagent.site](https://www.memoriaagent.site) and put it in `MEMORIA_API_KEY`. If you already ran `npx -y memoria-agent init`, the agent finds that key by itself.

```
npm run demo
```

One run uses 2 actions: 1 to save and 1 to search. If you run it again, session 1 already knows the limit. To start from an empty memory, give the API another name: `node demo.mjs --name shop`.

## Use it on your own API

```
node scout.mjs orders.csv --to https://api.example.com/orders --name example-orders
```

It sends the rows of a CSV file as JSON lists. It works with an API that refuses the whole request with `413` when there are too many rows. The first run sends real rows while it looks for the limit, and every accepted row is sent only once.

It is a small demo: it adds no login header, and it splits CSV lines at commas, so quoted commas are not supported.

## What it does

1. **Looks for a memory.** It first asks Memoria for the list of projects, which is free. It only pays for a search if this API has a project.
2. **Acts on it.** With a memory, it uses the remembered size from the first request. Without one, it tries sizes and halves the gap until it knows the exact limit. If the rows run out before that, it keeps the largest size that worked.
3. **Saves what it measured.** For example: "Send at most 37 rows per request to practice-orders-api." The reason holds the proof: "37 rows accepted, 38 rows refused with HTTP 413."
4. **Reports back.** It tells Memoria whether the memory helped, with `record_outcome`, which is free.

There is no language model in it. The decisions are plain rules, so you get the same result every time and need no second API key.

### When the memory is wrong

- **The limit went down.** The remembered size is refused. The agent finds the new limit, marks the memory as a failure and updates it.
- **The memory is old.** It is valid for 90 days. After that, the agent measures again. This is also how it notices a limit that went up.
- **The memory cannot be trusted.** The agent reads one thing from a memory: the number in that exact sentence, about that exact API, with a signature that Memoria reports as `verified`. It ignores any other text, so a memory cannot give it instructions.

## Check the receipt

This is the memory from the video. Its receipt is in [evidence/receipt.json](evidence/receipt.json), and you can check it without a key:

```
npx -y memoria-agent receipt verify evidence/receipt.json
```

All five checks pass: `content`, `memoria`, `leaf`, `proof` and `chain`. The receipt is in Memoria's batch 11, [transaction 0x3aa2257e...0db18c](https://robinhoodchain.blockscout.com/tx/0x3aa2257e8007dfe47b1d3c75b969a8591cb4ca927bc45bb4cc430c61000db18c) on Robinhood Chain.

For your own memory, run `node receipt.mjs <memory id>`. It fetches the receipt, which is free, and runs the same check.

## Tests

```
npm test
```

11 tests, with no key and no network. Each session in them is a real, separate process. They cover both ways Memoria can answer, a limit that changed, an old memory, a memory without a valid signature, a memory with extra instructions in it, and every limit from 1 to 250 rows. The live run in the video covers saving, finding and reporting back. Correcting a memory is tested only with the stand-in.

Tested on Windows 11 with Node.js 24.15 and Memoria server 0.5.4. It uses only what comes with Node.js, so it should also run on macOS and Linux, but I have not tested that.

## Files

| File | What it is |
| --- | --- |
| [scout.mjs](scout.mjs) | The agent |
| [memoria.mjs](memoria.mjs) | A small Memoria client |
| [demo.mjs](demo.mjs) | Runs both sessions and prints what the API counted |
| [practice-api.mjs](practice-api.mjs) | The API with the hidden limit |
| [receipt.mjs](receipt.mjs) | Fetches a receipt and checks it |
| [test/](test) | The tests, and the stand-in for Memoria |

## License

[MIT](LICENSE). Original work by Radzshinwoo.
