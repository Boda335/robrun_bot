const { Collection, MessageFlags } = require('discord.js');
require('module-alias/register');
const sellCommand = require('../src/Commands/misc/sell');
const houseCommand = require('../src/Commands/misc/house-panel');
const teamCommand = require('../src/Commands/misc/team');
const registerSlashCommands = require('../src/functions/registerSlashCommands');

function makeClient({ pending = [], teams = [] } = {}) {
  const tables = new Map();
  const seed = { selling: { state: { pending, sessions: [] } }, teams: Object.fromEntries(teams.map(team => [String(team.number), team])) };
  const db = {
    driver: { constructor: { name: 'MemoryDriver' } },
    table(name) {
      if (!tables.has(name)) {
        const rows = new Map(Object.entries(seed[name] || {}));
        tables.set(name, {
          cacheService: { delete() {} },
          async get(key) { return rows.get(String(key)) ?? null; },
          async set(key, value) { rows.set(String(key), structuredClone(value)); return true; },
          async all() { return [...rows].map(([key, value]) => ({ key, value: structuredClone(value) })); },
        });
      }
      return tables.get(name);
    },
  };
  return {
    db,
    config: { TEAM_ADMIN_ROLE_ID: '999999999999999999', MEMBER_SERVICES_GUILD_ID: '888888888888888888', SELL_PANEL_SESSION_TTL_MS: 840000 },
    user: { id: '222222222222222222' },
    application: { id: '666666666666666666' },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  };
}

function makeInteraction(subcommand = null) {
  const calls = [];
  const interaction = {
    id: `interaction-${Math.random()}`,
    token: 'test-token',
    user: { id: '555555555555555555' },
    guildId: '888888888888888888',
    channelId: '444444444444444444',
    deferred: false,
    replied: false,
    options: { getSubcommand: () => subcommand },
    member: { roles: { cache: new Collection([['999999999999999999', {}]]) } },
    inGuild: () => true,
    async deferReply(options) { calls.push(['deferReply', options]); interaction.deferred = true; },
    async followUp(payload) {
      calls.push(['followUp', payload]);
      interaction.replied = true;
      return { id: '333333333333333333', channelId: interaction.channelId, guildId: interaction.guildId, author: { id: '222222222222222222' } };
    },
    async editReply(payload) { calls.push(['editReply', payload]); interaction.replied = true; },
  };
  return { interaction, calls };
}

describe('critical slash command panels', () => {
  it('deploys exact slash command names and the sell/team subcommand schema', async () => {
    const commands = new Collection([
      [sellCommand.name, sellCommand],
      [houseCommand.name, houseCommand],
      [teamCommand.name, teamCommand],
    ]);
    const set = vi.fn().mockResolvedValue(undefined);
    const client = {
      commands,
      config: { slash: { global: true } },
      application: { commands: { fetch: async () => new Collection(), set } },
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    };
    await registerSlashCommands(client);
    const payload = set.mock.calls[0][0];
    expect(payload.map(command => command.name)).toEqual(['sell', 'house-panel', 'team']);
    expect(payload.find(command => command.name === 'sell').options.map(option => option.name)).toEqual(['panel']);
    expect(payload.find(command => command.name === 'team').options.map(option => option.name)).toEqual(['leaderboard']);
  });

  it('/sell panel routes the subcommand, acknowledges first, and sends a V2 follow-up', async () => {
    const client = makeClient();
    const { interaction, calls } = makeInteraction('panel');
    await sellCommand.interactionExecute(client, interaction);
    expect(calls.map(([name]) => name)).toEqual(['deferReply', 'editReply', 'followUp']);
    expect(calls[2][1].flags & MessageFlags.IsComponentsV2).toBeTruthy();
    expect(calls[2][1].components[0].toJSON().type).toBe(17);
    expect(client.logger.info.mock.calls.map(([message]) => message)).toEqual(expect.arrayContaining([
      expect.stringContaining('permission validation completed'),
      expect.stringContaining('database operation completed (0 pending requests)'),
      expect.stringContaining('panel construction completed'),
      expect.stringContaining('panel follow-up sent'),
    ]));
  });

  it('/house-panel acknowledges before sending its registration panel as V2 follow-up', async () => {
    const client = makeClient();
    const { interaction, calls } = makeInteraction();
    await houseCommand.interactionExecute(client, interaction);
    expect(calls.map(([name]) => name)).toEqual(['deferReply', 'editReply', 'followUp']);
    expect(calls[2][1].flags & MessageFlags.IsComponentsV2).toBeTruthy();
    const panel = calls[2][1].components[0].toJSON();
    expect(panel.type).toBe(17);
    expect(panel.components.some(component => component.type === 1 && component.components.some(button => button.custom_id === 'house_register'))).toBe(true);
    expect(panel.components.some(component => component.type === 1 && component.components.some(button => button.custom_id === 'house_delete' && button.label === 'حذف منزل | Delete House'))).toBe(true);
  });

  it('/team leaderboard fetches teams, sorts by XP, and sends a V2 panel', async () => {
    const teams = [
      { number: 1, name: 'Alpha', leaderId: '111111111111111111', members: [], xp: 5 },
      { number: 2, name: 'Beta', leaderId: '111111111111111112', members: [], xp: 20 },
    ];
    const client = makeClient({ teams });
    const { interaction, calls } = makeInteraction('leaderboard');
    await teamCommand.interactionExecute(client, interaction);
    expect(calls.map(([name]) => name)).toEqual(['deferReply', 'editReply', 'followUp']);
    expect(calls[2][1].flags & MessageFlags.IsComponentsV2).toBeTruthy();
    const text = calls[2][1].components[0].toJSON().components[0].content;
    expect(text.indexOf('Beta')).toBeLessThan(text.indexOf('Alpha'));
    expect(text).toContain('1. **#2 Beta**');
    expect(text).toContain('2. **#1 Alpha**');
  });

  it('/team leaderboard returns an English empty state when no teams exist', async () => {
    const client = makeClient();
    const { interaction, calls } = makeInteraction('leaderboard');
    await teamCommand.interactionExecute(client, interaction);
    const text = calls[2][1].components[0].toJSON().components[0].content;
    expect(text).toContain('No teams have been created yet.');
    expect(calls[2][1].flags & MessageFlags.IsComponentsV2).toBeTruthy();
  });
});
