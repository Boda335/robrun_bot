const { MessageFlags } = require('discord.js');
const { isAcknowledged, sendEphemeralError, sendPanelFollowUp } = require('../src/core/interactionResponses');

function interaction(overrides = {}) {
  return {
    deferred: false,
    replied: false,
    isAutocomplete: () => false,
    isMessageComponent: () => false,
    isChatInputCommand: () => false,
    isModalSubmit: () => false,
    reply: vi.fn().mockResolvedValue(undefined),
    followUp: vi.fn().mockResolvedValue(undefined),
    editReply: vi.fn().mockResolvedValue(undefined),
    respond: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('interaction response lifecycle', () => {
  it('identifies both deferred and replied interactions as acknowledged', () => {
    expect(isAcknowledged(interaction())).toBe(false);
    expect(isAcknowledged(interaction({ deferred: true }))).toBe(true);
    expect(isAcknowledged(interaction({ replied: true }))).toBe(true);
  });

  it('uses an initial ephemeral Components V2 reply when unacknowledged', async () => {
    const target = interaction();
    await sendEphemeralError(target);
    expect(target.reply).toHaveBeenCalledWith(expect.objectContaining({ flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral }));
  });

  it('edits a deferred command response instead of acknowledging twice', async () => {
    const target = interaction({ deferred: true, isChatInputCommand: () => true });
    await sendEphemeralError(target);
    expect(target.editReply).toHaveBeenCalledTimes(1);
    expect(target.reply).not.toHaveBeenCalled();
  });

  it('uses an ephemeral follow-up for an already deferred component update', async () => {
    const target = interaction({ deferred: true, isMessageComponent: () => true });
    await sendEphemeralError(target);
    expect(target.followUp).toHaveBeenCalledWith(expect.objectContaining({ flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral }));
    expect(target.editReply).not.toHaveBeenCalled();
  });

  it('responds with an empty choice list when an autocomplete handler fails', async () => {
    const target = interaction({ isAutocomplete: () => true });
    await sendEphemeralError(target);
    expect(target.respond).toHaveBeenCalledWith([]);
    expect(target.reply).not.toHaveBeenCalled();
  });

  it('finishes a deferred original response before sending a distinct panel follow-up', async () => {
    const calls = [];
    const target = interaction({
      deferred: true,
      editReply: vi.fn(async payload => { calls.push(['editReply', payload]); target.replied = true; }),
      followUp: vi.fn(async payload => { calls.push(['followUp', payload]); return { id: 'panel-id' }; }),
    });
    const payload = { components: ['v2-panel'], flags: MessageFlags.IsComponentsV2 };
    const sent = await sendPanelFollowUp(target, payload, 'Preparing the panel.');
    expect(sent.id).toBe('panel-id');
    expect(calls.map(([method]) => method)).toEqual(['editReply', 'followUp']);
    expect(calls[0][1].content).toBe('Preparing the panel.');
    expect(calls[1][1]).toBe(payload);
  });
});
