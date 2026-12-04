---
branch: claude/serene-wozniak-llufso
---

# Pause the morning digest from the account menu

*2026-12-04T16:38:24.146Z*

The account menu gains a pause for the daily Telegram digest: until a date you pick (it resumes that morning by itself), or — two deliberate steps away — with no end date. ASAP and due-time pings keep coming. The pause is enforced in the database: `claim_notifications` claims no digest while `digest_pause` holds a row whose `resume_on` is null or still ahead of the local date.

## The journey, in the running app (Playwright against the mock backend)

1. Not paused: one item, **Pause morning digest…**.

![](digest-pause-image-1.png)

2. The dialog: four presets computed from today (here Friday, Dec 4), a calendar whose today-and-earlier and beyond-90-days days are disabled, and **Next digest** tracking the selection. The no-end-date path is a quiet link bottom-left.

![](digest-pause-image-2.png)

3. After **Pause** and a full reload: the amber dot on the account icon, the status line, **Resume now** first, then **Change pause…**.

![](digest-pause-image-3.png)

4. **Change pause…** → **Pause with no end date…** leads to a confirm screen; **Back** is focused and keeps the earlier selection.

![](digest-pause-image-4.png)

5. After **Pause indefinitely** and a reload: the status line says there is no end date.

![](digest-pause-image-5.png)

6. **Resume now** acts at once: the dot goes and the trigger is back to plain *Account menu*.

![](digest-pause-image-6.png)

## The claim, against a real Postgres

Every migration applied to a throwaway cluster, then `claim_notifications` called as the Worker calls it, each morning at 07:05 Chicago with an ASAP message waiting. The digest is skipped while paused and claimed on `resume_on` itself; the ASAP ping is claimed every morning regardless.

```bash
node docs/demos/digest-pause/claim-while-paused.mjs
```

```output
Not paused:
  2031-01-05 07:05 → morning_digest + comms_asap

Paused until 2031-01-08 (the first morning it comes back):
  2031-01-06 07:05 → comms_asap
  2031-01-07 07:05 → comms_asap
  2031-01-08 07:05 → morning_digest + comms_asap

Paused with no end date:
  2031-01-09 07:05 → comms_asap
  2031-02-20 07:05 → comms_asap

Resume now (the row is deleted):
  2031-02-21 07:05 → morning_digest + comms_asap

digest_pause rows left: 0
```

## Storybook baselines

Two existing account-menu baselines move on purpose — the menu now carries **Pause morning digest…** above Sign out (baseline | changed pixels | new):

![](digest-pause-image-7.png)

![](digest-pause-image-8.png)

New baselines (no prior image, so no diff): the menu paused until a date, paused with no end date, the closed trigger with its amber dot, and the dialog's two screens — committed under `frontend/__image_snapshots__/`.
