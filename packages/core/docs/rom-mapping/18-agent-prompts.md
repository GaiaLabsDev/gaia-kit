# 18 Instructions and prompts for agents

For the person who starts the agents. An agent that maps does not need this page: its rules are in the `AGENTS.md` of [gaia-games](https://github.com/GaiaLabsDev/gaia-games/blob/main/AGENTS.md) and of [gaia-kit](https://github.com/GaiaLabsDev/gaia-kit/blob/main/AGENTS.md).

Copy a text, replace `<...>`, and send it. The prompts are short on purpose: a second copy of the rules would go out of date. A prompt only says **which work, how far, and what to hand back**.

## 1. Project instructions

Both repositories have a `CLAUDE.md` that loads their `AGENTS.md`, so a session that starts inside one of them needs nothing more. If your sessions start in the folder **above** them, save this there as `CLAUDE.md` (Claude Code) or `AGENTS.md` (other agents). Claude Code also reads it in every folder below, so its first line keeps it out of your other projects.

```markdown
# GaiaLabs game mapping

This applies to work on `gaia-games` and `gaia-kit`. For any other project in this folder, ignore it.

| Task | Folder | First command |
|---|---|---|
| Map a game: names, notes, blocks, types, text | `gaia-games` | `npm start <game>` |
| Change or repair a mapping tool or its guide | `gaia-kit` | `npm start` |

- Go to that folder, run the command, and read the `AGENTS.md` there before anything else. It says how to work, how to commit and when to stop.
- If there are older `gaia-*-baserom` folders, read them for reference and change nothing there.
- Plans and reports of a game are in `gaia-games/local/<game>/plans/`.
- Other agents work in these folders at the same time. Change only what your task covers.
- In documents, write "User", never a person's name.
- A finished step is not a reason to stop. Commit it, note it in the plan, take the next item.
```

## 2. Mapping

### Continue a game

```text
Work on <game> in gaia-games. Run `npm start <game>` and read what it lists.

Take the next open item of the plan and keep going, item by item, until every remaining item is parked or one of the stop cases in AGENTS.md applies. Commit after each step with `npm run commit`. Do not wait for me between steps.

Before you stop, write feedback as AGENTS.md says ("Feedback"). Write each concern as feedback, not only here: `npm run feedback <game> -- new concern "<title>" "<what you saw, what you would do>"` (`note F<n>` adds to one that is there). Name the F ids in your answer.

At the end, tell me: what is done, what is parked and why, any decision you need from me, and the feedback ids you wrote.
```

To limit it, add a line such as `Only items 12 to 15` or `Only region jp`.

### Start a new game

```text
Start mapping <game> (<region>) in gaia-games. Use `npm run new`, and follow guide 01 and then 04.

First get the all-Binary baseline through the byte-exact test. Then write the plan in local/<game>/plans/ in the order of guide 04, and commit both. Then start with the plan; you do not need my approval for it.

If the ROM differs from what the guide expects (memory map, compression, no COP), write down the evidence before you choose how to handle it.
```

### Port to a second region

```text
Port the map of <game> from <main region> to <other region>.

Exact matches (the same instructions and constants, only addresses differ) may go in together through a spec. Read every other candidate in both regions before you name it. The same position in a table proves nothing.

Then run `audit --suspects` for <other region> and settle every entry: rename it, or write a part note in this region that says what differs. Done when the list is empty or each entry left is an open question in the plan.
```

## 3. Audits

The byte-exact test cannot see a wrong name or a wrong note. These audits can. Use a new session that did not write the names, so that it does not defend them.

### Names that may be wrong

```text
Audit the names of <game> <region> in gaia-games. Change nothing in this run.

1. Run `audit --suspects` and read every entry in the code. For a second region also `audit --port=<base>`, and read each that differs.
2. Run `audit --counts`: memory operands without a real name, comments, and note shapes that many units share. Then `audit --sample=<seed> --sheet=<path>` with a seed of your choice, and write the seed into your report. For each drawn routine, read the code first and write down in one line what it does. Only then look at the name and the note.

Give me a table: label, what the code does, verdict (right / vague / wrong), proposed name, evidence. Put wrong ones first. Say how many of those drawn were right. If you could not tell, write that instead of guessing.

Write each concern as feedback, not only here; a run that changes nothing still does: `npm run feedback <game> -- new concern "<title>" "<what you saw, what you would do>"` (`note F<n>` adds to one that is there). Name the F ids in your answer.
```

### Notes that say too little or too much

```text
Audit the notes of <game> <region>, blocks <names or group>. Follow guide 14.

Look for notes that contradict the code, only repeat it, list callers, follow a template, or claim something nobody checked. Fix those with `merge`. Delete a note that says nothing instead of rewriting it. What you cannot settle goes into local/<game>/plans/revisit.md.

Commit per block. Tell me how many you fixed, deleted and left open, with three examples before and after.

Write each concern as feedback, not only here; a run that changes nothing still does: `npm run feedback <game> -- new concern "<title>" "<what you saw, what you would do>"` (`note F<n>` adds to one that is there). Name the F ids in your answer.
```

### Is this a good map?

```text
Review the map of <game> <region> in gaia-games. Change nothing in this run.

1. Run `audit --sanity` and read guide 04, "Byte-exact is not mapped".
2. For each check that found something, read five places in the bytes and the code around them. Say what each really is.
3. Answer the five questions of "Check yourself" for this map, with places as evidence. Compare with Illusion of Gaia.

Report what is wrong, why it happened (a tool, the guide, or a habit), and the order in which you would repair it. Do not use "the gate passes" as an argument.

Write each concern as feedback, not only here; a run that changes nothing still does: `npm run feedback <game> -- new concern "<title>" "<what you saw, what you would do>"` (`note F<n>` adds to one that is there). Name the F ids in your answer.
```

### What is left to map

```text
How complete is the map of <game> <region>? Read only.

Use `audit`, `npm run gate` and the plan. Report how much is still Binary and what it probably is, how many labels are still generated, which blocks have no note, and where the plan and the map disagree. "Byte-exact" is not "mapped": keep the two apart.

End with the five steps that would add the most, in order, each with how you would know that it is done.

Write each concern as feedback, not only here; a run that changes nothing still does: `npm run feedback <game> -- new concern "<title>" "<what you saw, what you would do>"` (`note F<n>` adds to one that is there). Name the F ids in your answer.
```

## 4. Tools

### Work off the requests

```text
You are the tool agent for gaia-kit. Run `npm start` there and read AGENTS.md: "Change the tools" and "Requests".

Take the open and accepted requests that `npm start` lists, one at a time. For each:
1. Claim it: a worktree on the branch tools/<game>-r<n>, with its own build, never the main checkout.
2. Triage it as AGENTS.md says, and write the verdict as a `Kit` line and status tag in the game's requests.md. Not needed: {declined}, with what to run instead, and go on.
3. A change to what core extracts or builds: {needs-user} with the one question, and go on. If I already said yes to it in the entry, build it.
4. Otherwise build it: test, guide and a CHANGES.md entry in one commit that ends with `Request: <game>-R<n>`. Check with type-check, build, tests, and gaia-games tests linked to your build, plus the dry run of the Case before and after.
5. Tag it {built <branch> <commit>} with a `Kit` line that says how the asker retests.

Also tag each request that `npm start` lists as merged with {released <commit>}. Then answer each open feedback entry that `npm start` lists, with `npm run feedback <game> -- kit F<n> <answer> "<text>"` in gaia-games; what only I can settle gets the answer `user` with the one question.

Change only the tag and your Kit lines in a requests.md, never [x]. Do not merge, push or build the main checkout.

At the end, tell me per request: verdict, branch and commit, test results, and each question you need me to answer. Then list what `npm start` shows under "For User": each concern and each entry answered `user`, with its id.
```

To limit it, add `Only iog-R1`. The same prompt works on a schedule: with nothing open or accepted, the agent says so and stops.

### Take one request

```text
Take request <game>-R<n> in gaia-kit. Run `npm start`, then follow "Requests" and "Change the tools" in AGENTS.md: claim it with its branch, triage it, build it if it is needed, and tag it.

Hand back the verdict, the branch and commit, what changes for mapping agents (the CHANGES.md entry), and the test results.
```

### Does this feature earn its place?

```text
Review <feature or branch> in gaia-kit. Change nothing.

For each feature: which real case needed it, which games use it today (count the uses), and what would happen without it? Could the tool do it by itself instead of offering an option? Try it on a finished map, where the right answer is known.

Give me one line per feature: keep, make automatic, simplify or remove, with the evidence.
```

## 5. When an agent goes off course

| What you see | Send |
|---|---|
| It stops after each step | `Keep going through the plan. Stop only for the cases in AGENTS.md.` |
| It reads tool source or writes its own tool | `Use the commands. Show me the command that comes closest and where it falls short, then write a request, park the item and go on.` |
| It says "done" without proof | `Show me the command you ran and its output. What did you not check?` |
| It asks for a new feature | `Test the premise first: the raw bytes, the other region, a similar case in this ROM. What did you find?` |
| A tool agent marks requests done itself | `Only the asker ticks [x]. Set the tag and a Kit line that says how to retest.` |
| It raises a concern only in chat | `Write it as feedback: npm run feedback <game> -- new concern "<title>" "<what you saw, what you would do>", and give me its id.` |
| It loops on one problem | `Park it: write down what you tried and what would settle it. Take the next item.` |
| It answers "is it good?" with "the gate passes" | `The gate proves bytes. Run audit --sanity, open three files at random, and tell me what a stranger would understand.` |
| It types gaps `Binary` or `Byte` to move on | `What are these bytes? Read them with the code before and after, and show me five.` |
| You want to know where it stands | `Status in five lines: done, in progress, parked, needs me, next. Then go on.` |

## Writing your own

- Say when it is done, in a way the agent can check itself: "the list is empty" works, "improve the names" does not.
- Say whether it may change things. "Audit" alone can mean either.
- Say how far it may go without you. Otherwise it will ask.
- One game per session. For a second task, start a second session.
