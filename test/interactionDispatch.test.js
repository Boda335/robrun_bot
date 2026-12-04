require('module-alias/register');
const { Collection, MessageFlags } = require('discord.js');
const interactionCreate = require('../src/events/interactionCreate/interactionCreate');

function makeClient(command) {
  const client = {
    commands: new Collection(),
    ComponentsAction: new Collection(),
    config: { Owners: [] },
    cooldowns: new Collection(),
    errorHandler: {
      report: vi.fn(),
      safeExecute: async fn => {
        try { return await fn(); }
        catch (error) { client.errorHandler.report(error.stack || error.message); }
      },
    },
  };
  if (command) client.commands.set(command.name, command);
  return client;
}

function baseInteraction(overrides = {}) {
  return {
    type: 2, id: 'test-interaction', user: { id: 'user-1' }, guildId: null, channelId: 'channel-1',
    commandName: 'test', customId: undefined, deferred: false, replied: false,
    isAutocomplete: () => false, isChatInputCommand: () => false, isButton: () => false,
    isModalSubmit: () => false, isAnySelectMenu: () => false,
    options: { data: [] },
    reply: vi.fn(async () => { target.replied = true; }),
    ...overrides,
  };
  // The target is assigned by the caller after this object is initialized.
}

describe('shared interaction dispatch', () => {
  it('returns an Arabic ephemeral V2 error if a command handler returns without acknowledging', async () => {
    const command = { name: 'test', category: 'misc', dmonly: true, cooldown: 0, interactionExecute: async () => undefined };
    const client = makeClient(command);
    const target = baseInteraction({ isChatInputCommand: () => true });
    target.client = { cooldowns: client.cooldowns };
    target.reply = vi.fn(async () => { target.replied = true; });

    await interactionCreate.execute(client, target);

    expect(client.errorHandler.report).toHaveBeenCalledWith(expect.stringContaining('completed without acknowledging interaction'));
    expect(target.reply).toHaveBeenCalledWith(expect.objectContaining({ flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral }));
  });

  it('returns an error for an expired component custom ID without throwing', async () => {
    const client = makeClient();
    const target = baseInteraction({
      customId: 'expired:panel',
      isButton: () => true,
      ComponentsAction: undefined,
      reply: vi.fn(async () => { target.replied = true; }),
    });
    target.inGuild = () => true;
    await interactionCreate.execute(client, target);
    expect(client.errorHandler.report).toHaveBeenCalledWith(expect.stringContaining('completed without acknowledging interaction'));
    expect(target.reply).toHaveBeenCalledTimes(1);
  });
});
