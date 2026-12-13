declare const process: { env: Record<string, string | undefined> };

const CATEGORY_LABELS: Record<string, string> = {
  immunity: 'Wrong Immunity / Rule',
  ambiguous: 'Ambiguous / Impossible',
  damage: 'Wrong Damage Calc',
  ui: 'UI / Sprite Bug',
  other: 'Other',
};

interface SnapshotActor {
  side?: string;
  species?: string;
  types?: string[];
  hpPercent?: number;
  speedStat?: number;
  ability?: string;
  item?: string | null;
  selectedMove?: { name?: string } | null;
}

interface SnapshotPayload {
  objective?: string;
  setupSummary?: string;
  field?: {
    trickRoom?: boolean;
    weather?: string | null;
    terrain?: string | null;
    allyTailwind?: boolean;
    foeTailwind?: boolean;
  };
  actors?: SnapshotActor[];
}

function formatIssueBody(params: {
  reportId: string;
  createdAt: number | string;
  categoryLabel: string;
  scenarioId: string;
  title: string;
  mode: string;
  difficulty: string;
  note: string;
  snapshot: SnapshotPayload | null;
}): string {
  const { reportId, createdAt, categoryLabel, scenarioId, title, mode, difficulty, note, snapshot } =
    params;

  const lines: string[] = [
    `### PokéGrid Bug Report (${categoryLabel})`,
    `- **Report ID**: \`${reportId}\``,
    `- **Submitted**: ${new Date(Number(createdAt) || Date.now()).toISOString()}`,
    `- **Scenario Title**: ${title || '(none)'}`,
    `- **Scenario ID**: \`${scenarioId}\``,
    `- **Mode / Difficulty**: ${mode || 'unknown'} / ${difficulty || 'unknown'}`,
  ];

  if (note) {
    lines.push(`- **Player Note**: ${note}`);
  }

  if (snapshot) {
    if (snapshot.objective) lines.push(`- **Objective**: ${snapshot.objective}`);
    if (snapshot.setupSummary) lines.push(`- **Setup**: ${snapshot.setupSummary}`);

    if (snapshot.field) {
      const fieldBits = [
        snapshot.field.trickRoom ? 'Trick Room' : null,
        snapshot.field.weather ? `Weather: ${snapshot.field.weather}` : null,
        snapshot.field.terrain ? `Terrain: ${snapshot.field.terrain}` : null,
        snapshot.field.allyTailwind ? 'Ally Tailwind' : null,
        snapshot.field.foeTailwind ? 'Foe Tailwind' : null,
      ].filter(Boolean);
      lines.push(`- **Field**: ${fieldBits.length > 0 ? fieldBits.join(', ') : 'Clear'}`);
    }

    if (Array.isArray(snapshot.actors) && snapshot.actors.length > 0) {
      lines.push('', '**Board Snapshot:**');
      for (const a of snapshot.actors) {
        const typesStr = Array.isArray(a.types) ? a.types.join('/') : '';
        const moveStr = a.selectedMove?.name ? ` · Move: ${a.selectedMove.name}` : '';
        lines.push(
          `- [${a.side ?? '?'}] **${a.species ?? '?'}** (${typesStr}) · ${a.hpPercent ?? '?'}% HP · Spe ${a.speedStat ?? '?'} · Ability: ${a.ability ?? '?'} · Item: ${a.item ?? 'None'}${moveStr}`
        );
      }
    }

    const rawJson = JSON.stringify(snapshot, null, 2);
    const truncatedJson =
      rawJson.length > 12000 ? `${rawJson.slice(0, 12000)}\n... (truncated)` : rawJson;
    lines.push(
      '',
      '<details>',
      '<summary>Raw JSON Snapshot</summary>',
      '',
      '```json',
      truncatedJson,
      '```',
      '',
      '</details>'
    );
  }

  return lines.join('\n');
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || !body.scenarioId || !body.category) {
      return Response.json(
        { ok: false, error: 'Missing required scenarioId or category.' },
        { status: 400 }
      );
    }

    const reportId =
      typeof body.id === 'string' && body.id.trim()
        ? body.id
        : `rep-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const category = String(body.category);
    const categoryLabel = CATEGORY_LABELS[category] ?? category;
    const scenarioId = String(body.scenarioId);
    const title = String(body.title ?? '');
    const mode = String(body.mode ?? '');
    const difficulty = String(body.difficulty ?? '');
    const note = String(body.note ?? '').slice(0, 1000);
    const createdAt = body.createdAt ?? Date.now();
    const snapshot = (body.snapshot ?? null) as SnapshotPayload | null;

    console.log(
      '[POKEGRID_ISSUE_REPORT]',
      JSON.stringify({
        id: reportId,
        createdAt,
        category,
        scenarioId,
        title,
        mode,
        difficulty,
        note,
        snapshot,
      })
    );

    const token = process.env.GITHUB_TOKEN?.trim();
    const repoSlug = process.env.GITHUB_REPO?.trim() || 'zvandehy/pokemon-puzzles';

    if (!token) {
      return Response.json({
        ok: true,
        id: reportId,
        githubCreated: false,
        reason: 'GITHUB_TOKEN not configured',
      });
    }

    const issueTitle = `[Puzzle Report · ${categoryLabel}] ${title || scenarioId} (${scenarioId})`.slice(
      0,
      240
    );
    const issueBody = formatIssueBody({
      reportId,
      createdAt,
      categoryLabel,
      scenarioId,
      title,
      mode,
      difficulty,
      note,
      snapshot,
    });

    const ghRes = await fetch(`https://api.github.com/repos/${repoSlug}/issues`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        'User-Agent': 'pokegrid-issue-reporter',
      },
      body: JSON.stringify({
        title: issueTitle,
        body: issueBody,
        labels: ['puzzle-report'],
      }),
    });

    if (!ghRes.ok) {
      const errText = await ghRes.text().catch(() => '');
      console.error(
        `[POKEGRID_ISSUE_REPORT] GitHub issue creation failed (${ghRes.status}): ${errText.slice(0, 500)}`
      );
      return Response.json({
        ok: true,
        id: reportId,
        githubCreated: false,
        error: `GitHub API returned ${ghRes.status}`,
      });
    }

    const ghData = (await ghRes.json()) as { html_url?: string; number?: number };
    return Response.json({
      ok: true,
      id: reportId,
      githubCreated: true,
      issueUrl: ghData.html_url ?? null,
      issueNumber: ghData.number ?? null,
    });
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON payload.' }, { status: 400 });
  }
}
