'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { MessageFlags } = require('discord.js');
const { GoodDB, JSONDriver } = require('good.db');
const teamComponent = require('../src/ComponentsAction/public/team');
const { createTeam, getTeam } = require('../src/core/teamManagement');

const adminId = '111111111111111111';
const botId = '222222222222222222';
const guildId = '333333333333333333';
const channelId = '444444444444444444';

async function makeContext() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'robrun-team-delete-'));
  const db = new GoodDB(new JSONDriver({ path: path.join(directory, 'database.json'), format: true }), {
    nested: '..', nestedIsEnabled: true, table: 'ForgecordDB', cache: { isEnabled: true, capacity: 256 },
  });
  const client = {
    db,
    config: { TEAM_ADMIN_ROLE_ID: '555555555555555555' },
    user: { id: botId },
    application: { id: '666666666666666666' },
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  };
  const message = {
    id: '777777777777777777',
    channelId,
    guildId,
    author: { id: botId },
    flags: { has: flag => flag === MessageFlags.IsComponentsV2 },
    components: [],
  };
  const base = {
    user: { id: adminId },
    guildId,
    channelId,
    token: 'fake-webhook-token',
    member: { roles: { cache: { has: id => id === client.config.TEAM_ADMIN_ROLE_ID } } },
    inGuild: () => true,
    message,
    async reply(payload) { base.replyPayload = payload; },
    async update(payload) { message.components = payload.components; base.updated = payload; },
    async deferUpdate() { base.deferredUpdate = true; },
    async editReply(payload) { message.components = payload.components; base.edited = payload; },
    async followUp(payload) { message.components = payload.components; base.followed = payload; return message; },
  };
  const team = await createTeam(client, { name: 'Delete Target', leaderId: '888888888888888888', createdBy: adminId, guildId });
  return { client, db, directory, message, base, team };
}

async function openConfirmation(context) {
  const { client, message, base, team } = context;
  Object.assign(base, { customId: 'team:edit', deferredUpdate: false, isButton: () => true });
  await teamComponent.action(client, base);
  Object.assign(base, { customId: 'team:select', values: [String(team.number)], isButton: () => false, isStringSelectMenu: () => true });
  await teamComponent.action(client, base);
  Object.assign(base, { customId: `team:action:${team.number}`, values: ['delete'], isStringSelectMenu: () => true });
  await teamComponent.action(client, base);
  const json = message.components[0].toJSON();
  const confirmButton = json.components.find(component => component.type === 1).components[0];
  return { ...context, confirmId: confirmButton.custom_id };
}

describe('team deletion confirmation workflow', () => {
  let context;
  afterEach(async () => {
    vi.useRealTimers();
    if (context?.db?.driver?.db?.close) context.db.driver.db.close();
    if (context?.directory) await fs.rm(context.directory, { recursive: true, force: true });
    context = null;
  });

  it('deletes only after the same authorized admin confirms and returns to team selection', async () => {
    context = await makeContext();
    context = await openConfirmation(context);
    expect(await getTeam(context.client, context.team.number)).not.toBeNull();

    context.base.customId = context.confirmId;
    context.base.isButton = () => true;
    await teamComponent.action(context.client, context.base);

    expect(await getTeam(context.client, context.team.number)).toBeNull();
    expect(context.base.deferredUpdate).toBe(true);
    expect(context.base.edited.components[0].toJSON().components[0].content).toContain('Deleted Team #1 — Delete Target');
  });

  it('cancel leaves team data untouched', async () => {
    context = await makeContext();
    context = await openConfirmation(context);
    const cancelId = context.message.components[0].toJSON().components.find(component => component.type === 1).components[1].custom_id;
    context.base.customId = cancelId;
    context.base.isButton = () => true;
    await teamComponent.action(context.client, context.base);
    expect(await getTeam(context.client, context.team.number)).not.toBeNull();
    expect(context.message.components[0].toJSON().components[0].content).toContain('Team #1 — Delete Target');
  });

  it('rejects an expired confirmation and does not change the team', async () => {
    vi.useFakeTimers();
    context = await makeContext();
    context = await openConfirmation(context);
    await vi.advanceTimersByTimeAsync(121_000);
    context.base.customId = context.confirmId;
    context.base.isButton = () => true;
    await teamComponent.action(context.client, context.base);
    expect(await getTeam(context.client, context.team.number)).not.toBeNull();
    expect(context.base.replyPayload).toBeDefined();
  });

  it('rejects an unauthorized administrator attempt', async () => {
    context = await makeContext();
    context = await openConfirmation(context);
    context.base.member.roles.cache.has = () => false;
    context.base.customId = context.confirmId;
    context.base.isButton = () => true;
    await teamComponent.action(context.client, context.base);
    expect(await getTeam(context.client, context.team.number)).not.toBeNull();
    expect(context.base.replyPayload).toBeDefined();
  });
});
