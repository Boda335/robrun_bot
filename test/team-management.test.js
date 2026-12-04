'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Collection, ComponentType, MessageFlags } = require('discord.js');
const { GoodDB, JSONDriver } = require('good.db');
const { addMember, changeLeader, changeXp, createTeam, getTeam, listTeams, markPenaltyPaid, recordPenalty, removeMember, updateFinancial } = require('../src/core/teamManagement');
const { hasAdminRole, leaderboardView, penaltyManagementView, teamManagementView, teamPanel } = require('../src/core/teamViews');
const { teamPicker } = require('../src/core/teamViews');
const teamPanelCommand = require('../src/Commands/misc/team-panel');
const teamCommand = require('../src/Commands/misc/team');

const admin = '111111111111111111';
const leaderA = '222222222222222222';
const memberA = '333333333333333333';
const memberB = '444444444444444444';
const memberC = '555555555555555555';

async function makeClient() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'robrun-teams-'));
  const db = new GoodDB(new JSONDriver({ path: path.join(directory, 'database.json'), format: true }), {
    nested: '..', nestedIsEnabled: true, table: 'ForgecordDB', cache: { isEnabled: true, capacity: 1024 },
  });
  return { directory, db, config: { TEAM_ADMIN_ROLE_ID: '999999999999999999' }, logger: { error: vi.fn(), warn: vi.fn() } };
}

describe('team management', () => {
  let client;
  afterEach(async () => {
    if (client?.db?.driver?.db?.close) client.db.driver.db.close();
    if (client?.directory) await fs.rm(client.directory, { recursive: true, force: true });
    client = null;
  });

  it('allocates sequential numbers atomically and keeps zero defaults and the chosen leader', async () => {
    client = await makeClient();
    const teams = await Promise.all([
      createTeam(client, { name: 'Alpha', leaderId: leaderA, createdBy: admin }),
      createTeam(client, { name: 'Beta', leaderId: memberA, createdBy: admin }),
      createTeam(client, { name: 'Gamma', leaderId: memberB, createdBy: admin }),
    ]);
    expect(teams.map(team => team.number)).toEqual([1, 2, 3]);
    expect(teams[0]).toMatchObject({ leaderId: leaderA, members: [], money: 0, laundering: 0, penalties: 0, xp: 0, createdBy: admin });
  });

  it('enforces unique team membership, max size, removal, and leadership transition', async () => {
    client = await makeClient();
    const team = await createTeam(client, { name: 'Wolves', leaderId: leaderA, createdBy: admin });
    await addMember(client, team.number, memberA);
    await addMember(client, team.number, memberB);
    await expect(addMember(client, team.number, memberA)).rejects.toThrow(/already in this team/i);
    await expect(addMember(client, team.number, memberC)).rejects.toThrow(/full/i);
    await expect(addMember(client, team.number, leaderA)).rejects.toThrow(/already in this team/i);
    const changed = await changeLeader(client, team.number, memberA);
    expect(changed.leaderId).toBe(memberA);
    expect(changed.members).toEqual([memberB, leaderA]);
    await expect(removeMember(client, team.number, memberA)).rejects.toThrow();
    const other = await createTeam(client, { name: 'Hawks', leaderId: memberC, createdBy: admin });
    await expect(addMember(client, other.number, leaderA)).rejects.toThrow();
    expect((await removeMember(client, team.number, leaderA)).members).toEqual([memberB]);
  });

  it('updates money, laundering, XP, and violation history without negative values', async () => {
    client = await makeClient();
    const team = await createTeam(client, { name: 'Crew', leaderId: leaderA, createdBy: admin });
    await updateFinancial(client, team.number, 'money', 1_500_000);
    await updateFinancial(client, team.number, 'laundering', 500_000);
    await expect(updateFinancial(client, team.number, 'penalties', -1)).rejects.toThrow();
    const penalty = await recordPenalty(client, team.number, 'Test violation', 750, admin);
    expect(penalty.penalty.description).toBe('Test violation');
    expect(penalty.penalty.fineAmount).toBe(750);
    expect(penalty.team.penalties).toBe(750);
    const paid = await markPenaltyPaid(client, team.number, penalty.penalty.id, admin);
    expect(paid.penalty).toMatchObject({ status: 'PAID', paidBy: admin });
    expect(paid.team.penalties).toBe(0);
    await changeXp(client, team.number, 15, 'add');
    expect((await changeXp(client, team.number, 4, 'remove')).xp).toBe(11);
    await expect(changeXp(client, team.number, 12, 'remove')).rejects.toThrow();
    expect((await getTeam(client, team.number)).money).toBe(1_500_000);
  });

  it('shows English V2 management, penalty, selection, and leaderboard views', async () => {
    client = await makeClient();
    const team = await createTeam(client, { name: 'Alpha', leaderId: leaderA, createdBy: admin });
    const view = teamManagementView(team).toJSON();
    expect(view.type).toBe(ComponentType.Container);
    expect(view.components[0].content).toContain(`<@${leaderA}>`);
    expect(teamPicker([team]).toJSON().components.some(component => component.type === ComponentType.ActionRow)).toBe(true);
    expect(leaderboardView([team]).toJSON().components[0].content).toContain('#1 Alpha');
    expect(teamPanel().toJSON().components[1].components.map(button => button.label)).toEqual(['Create Team', 'Manage Teams']);
    expect(penaltyManagementView({ ...team, penaltyHistory: [] }).toJSON().components[0].content).toContain('no unpaid penalties');
    const member = { roles: { cache: new Collection([[client.config.TEAM_ADMIN_ROLE_ID, {}]]) } };
    expect(hasAdminRole({ inGuild: () => true, member }, client)).toBe(true);
    expect(hasAdminRole({ inGuild: () => true, member: { roles: { cache: new Collection() } } }, client)).toBe(false);
    expect(teamCommand.options.map(option => option.name)).toEqual(['leaderboard']);
  });

  it('posts the management panel as a V2 follow-up message', async () => {
    let payload;
    let deleted = false;
    const interaction = {
      deferred: false,
      replied: false,
      deferReply: async () => { interaction.deferred = true; },
      editReply: async () => { interaction.deferred = false; interaction.replied = true; },
      followUp: async value => { payload = value; },
      deleteReply: async () => { deleted = true; },
    };
    await teamPanelCommand.interactionExecute({}, interaction);
    expect(payload.flags).toBe(MessageFlags.IsComponentsV2);
    expect(payload.components[0].toJSON().type).toBe(ComponentType.Container);
    expect(deleted).toBe(false);
    expect(interaction.replied).toBe(true);
  });

  it('reads all persisted records using the existing project database', async () => {
    client = await makeClient();
    await createTeam(client, { name: 'First', leaderId: leaderA, createdBy: admin });
    expect((await listTeams(client)).map(team => team.number)).toEqual([1]);
  });
});
