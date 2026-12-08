'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { ROOT_DIR } = require('./paths');
const { getTable } = require('./databaseTables');

const TEAM_TABLE = 'teams';
const COUNTER_TABLE = 'teamCounters';
const MAX_MEMBERS = 2;
const writeTails = new WeakMap();

async function syncTeamSafely(client, number) {
  try {
    await require('./teamMessages').syncTeamMessage(client, number);
  } catch (error) {
    client.logger?.warn?.(`Team #${number} was saved, but its public information message could not be synchronized:`, error);
  }
}

async function withJsonFileLock(driver, callback) {
  const filename = path.resolve(driver.path);
  await fs.mkdir(path.dirname(filename), { recursive: true });
  const lockFilename = `${filename}.team-counter.lock`;
  let lock;
  const startedAt = Date.now();
  while (!lock) {
    try {
      lock = await fs.open(lockFilename, 'wx');
      await lock.writeFile(JSON.stringify({ pid: process.pid, createdAt: Date.now() }));
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const stat = await fs.stat(lockFilename);
        if (Date.now() - stat.mtimeMs > 60_000) {
          await fs.rm(lockFilename, { force: true });
          continue;
        }
      } catch (statError) {
        if (statError.code === 'ENOENT') continue;
        throw statError;
      }
      if (Date.now() - startedAt > 15_000) throw new Error('Timed out waiting for the team database lock.');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  try {
    return await callback(filename);
  } finally {
    await lock.close();
    await fs.rm(lockFilename, { force: true });
  }
}

function withTeamWriteLock(client, callback) {
  const db = client.db;
  const previous = writeTails.get(db) || Promise.resolve();
  let release;
  const current = new Promise(resolve => { release = resolve; });
  writeTails.set(db, current);

  return previous.then(() => db.driver?.constructor?.name === 'JSONDriver'
    ? withJsonFileLock(db.driver, callback)
    : callback()).finally(() => {
    release();
    if (writeTails.get(db) === current) writeTails.delete(db);
  });
}

function normalizeTeam(team, key) {
  if (!team || typeof team !== 'object') return null;
  const number = Number(team.number ?? key);
  if (!Number.isSafeInteger(number) || number < 1) return null;

  const leaderId = String(team.leaderId || '');
  const members = [...new Set((Array.isArray(team.members) ? team.members : []).map(String))]
    .filter(memberId => memberId && memberId !== leaderId);
  const numeric = (value, fallback = 0) => {
    const result = Number(value ?? fallback);
    return Number.isFinite(result) && result >= 0 ? result : fallback;
  };
  const result = {
    ...team,
    number,
    name: String(team.name || `Team ${number}`),
    leaderId,
    members,
    money: numeric(team.money),
    laundering: numeric(team.laundering),
    penalties: numeric(team.penalties ?? team.plants),
    penaltyHistory: Array.isArray(team.penaltyHistory)
      ? team.penaltyHistory.filter(entry => entry && typeof entry.description === 'string').map(entry => ({
        description: entry.description,
        addedBy: String(entry.addedBy || ''),
        createdAt: entry.createdAt ? new Date(entry.createdAt) : new Date(0),
      }))
      : [],
    xp: numeric(team.xp),
    createdBy: String(team.createdBy || leaderId),
    createdAt: team.createdAt ? new Date(team.createdAt) : new Date(0),
  };
  delete result.plants;
  return result;
}

async function getTeam(client, number) {
  if (!Number.isSafeInteger(Number(number)) || Number(number) < 1) return null;
  const table = await getTable(client, TEAM_TABLE);
  table.cacheService?.delete(String(Number(number)));
  return normalizeTeam(await table.get(String(Number(number))), String(Number(number)));
}

async function listTeams(client) {
  const table = await getTable(client, TEAM_TABLE);
  const rows = await table.all('array');
  return rows
    .map(row => normalizeTeam(row.value, row.key))
    .filter(Boolean)
    .sort((a, b) => a.number - b.number);
}

function parseCounter(value) {
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return null; }
  }
  return value;
}

async function allocateJsonCounter(driver, minimumSequence) {
  const filename = path.resolve(driver.path);
  await fs.mkdir(path.dirname(filename), { recursive: true });
  let data = {};
  try { data = JSON.parse(await fs.readFile(filename, 'utf8')); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const counterRows = data[COUNTER_TABLE] || {};
  const prior = parseCounter(counterRows.team);
  const sequence = Math.max(Number(prior?.seq) || 0, minimumSequence) + 1;
  data[COUNTER_TABLE] = { ...counterRows, team: { _id: 'team', seq: sequence } };
  const tempFilename = `${filename}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(tempFilename, JSON.stringify(data, null, driver.format ? 2 : undefined), 'utf8');
  await fs.rename(tempFilename, filename);
  return sequence;
}

async function allocateSqliteCounter(driver, minimumSequence) {
  const db = driver.db;
  const allocate = db.transaction(() => {
    const row = db.prepare('SELECT value FROM teamCounters WHERE key = ?').get('team');
    const prior = parseCounter(row?.value);
    const sequence = Math.max(Number(prior?.seq) || 0, minimumSequence) + 1;
    db.prepare('INSERT OR REPLACE INTO teamCounters (key, value) VALUES (?, ?)')
      .run('team', JSON.stringify({ _id: 'team', seq: sequence }));
    return sequence;
  });
  return allocate.immediate();
}

async function allocateMysqlCounter(driver, minimumSequence) {
  const connection = await driver.pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute('INSERT IGNORE INTO `teamCounters` (`key`, `value`) VALUES (?, ?)', ['team', JSON.stringify({ _id: 'team', seq: 0 })]);
    const [rows] = await connection.execute('SELECT `value` FROM `teamCounters` WHERE `key` = ? FOR UPDATE', ['team']);
    const prior = parseCounter(rows[0]?.value);
    const sequence = Math.max(Number(prior?.seq) || 0, minimumSequence) + 1;
    await connection.execute('UPDATE `teamCounters` SET `value` = ? WHERE `key` = ?', [JSON.stringify({ _id: 'team', seq: sequence }), 'team']);
    await connection.commit();
    return sequence;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function allocateMongoCounter(driver, minimumSequence) {
  const collection = driver.db.collection(COUNTER_TABLE);
  const pipeline = [{ $set: {
    key: { $literal: 'team' },
    value: {
      _id: { $literal: 'team' },
      seq: { $add: [{ $max: [{ $ifNull: ['$value.seq', 0] }, minimumSequence] }, 1] },
    },
  } }];
  let result;
  try {
    result = await collection.findOneAndUpdate({ key: 'team' }, pipeline, { upsert: true, returnDocument: 'after' });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    result = await collection.findOneAndUpdate({ key: 'team' }, pipeline, { returnDocument: 'after' });
  }
  const document = result?.value?.key ? result.value : result;
  const sequence = Number(document?.value?.seq);
  if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error('The team counter returned an invalid sequence.');
  return sequence;
}

async function allocateNextTeamNumber(client, minimumSequence = 0) {
  const table = await getTable(client, COUNTER_TABLE);
  const driver = client.db.driver;
  switch (driver?.constructor?.name) {
    case 'JSONDriver': return allocateJsonCounter(driver, minimumSequence);
    case 'SQLiteDriver': return allocateSqliteCounter(driver, minimumSequence);
    case 'MySQLDriver': return allocateMysqlCounter(driver, minimumSequence);
    case 'MongoDBDriver': return allocateMongoCounter(driver, minimumSequence);
    default: {
      // GoodDB's generic add() is synchronous and the service write lock
      // serializes it for any other in-process driver supported by the client.
      const current = parseCounter(await table.get('team'));
      const sequence = Math.max(Number(current?.seq) || 0, minimumSequence) + 1;
      if (!await table.set('team', { _id: 'team', seq: sequence })) throw new Error('The team counter could not be saved.');
      return sequence;
    }
  }
}

function normalizeTeamName(name) {
  if (typeof name !== 'string') throw new Error('Team Name is required.');
  const normalized = name.trim().replace(/\s+/g, ' ');
  if (normalized.length < 2 || normalized.length > 50) throw new Error('Team Name must be between 2 and 50 characters.');
  if (/[\r\n<>]/.test(normalized)) throw new Error('Team Name contains unsupported characters.');
  return normalized;
}

function assertId(id, label = 'User') {
  const value = String(id || '');
  if (!/^\d{15,25}$/.test(value)) throw new Error(`${label} is invalid.`);
  return value;
}

function validateTeam(team) {
  team.leaderId = assertId(team.leaderId, 'Leader');
  team.members = Array.isArray(team.members) ? team.members.map(id => assertId(id, 'Member')) : [];
  if (team.members.includes(team.leaderId)) throw new Error('The team leader cannot also be listed as a member.');
  if (new Set(team.members).size !== team.members.length) throw new Error('Duplicate team members are not allowed.');
  if (team.members.length > MAX_MEMBERS) throw new Error('A team can have at most three people, including its leader.');
  for (const field of ['money', 'laundering', 'penalties', 'xp']) {
    if (!Number.isFinite(team[field]) || team[field] < 0) throw new Error(`${field} must be a valid non-negative number.`);
  }
  return team;
}

function stableValue(value) {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
  return value;
}

function teamRevision(team) {
  const normalized = normalizeTeam(team, team?.number);
  return createHash('sha256').update(JSON.stringify(stableValue(normalized))).digest('hex');
}

async function createTeam(client, { name, leaderId, createdBy, guildId }) {
  const created = await withTeamWriteLock(client, async () => {
    const normalizedName = normalizeTeamName(name);
    const leader = assertId(leaderId, 'Leader');
    const creator = assertId(createdBy, 'Administrator');
    const teams = await listTeams(client);
    if (teams.some(team => team.name.toLocaleLowerCase('en-US') === normalizedName.toLocaleLowerCase('en-US'))) {
      throw new Error('A team with that name already exists. Choose a different name.');
    }
    if (teams.some(team => team.leaderId === leader || team.members.includes(leader))) {
      throw new Error('That user already belongs to another team.');
    }
    const nextNumber = await allocateNextTeamNumber(client, Math.max(0, ...teams.map(team => team.number)));
    const team = validateTeam({
      number: nextNumber,
      name: normalizedName,
      leaderId: leader,
      members: [],
      money: 0,
      laundering: 0,
      penalties: 0,
      xp: 0,
      createdBy: creator,
      ...(guildId ? { guildId: assertId(guildId, 'Server') } : {}),
      createdAt: new Date(),
    });
    const table = await getTable(client, TEAM_TABLE);
    const saved = await table.set(String(team.number), team);
    if (!saved) throw new Error('The team could not be saved. Please try again.');
    return team;
  });
  await syncTeamSafely(client, created.number);
  return created;
}

async function updateTeam(client, number, update) {
  const updated = await withTeamWriteLock(client, async () => {
    const team = await getTeam(client, number);
    if (!team) throw new Error('That team no longer exists. Refresh the team list and try again.');
    const next = validateTeam(await update({ ...team, members: [...team.members] }));
    const table = await getTable(client, TEAM_TABLE);
    const saved = await table.set(String(next.number), next);
    if (!saved) throw new Error('The team could not be updated. Please try again.');
    return next;
  });
  await syncTeamSafely(client, updated.number);
  return updated;
}

async function renameTeam(client, number, name) {
  const normalizedName = normalizeTeamName(name);
  const renamed = await withTeamWriteLock(client, async () => {
    const allTeams = await listTeams(client);
    const current = allTeams.find(team => team.number === Number(number));
    if (!current) throw new Error('That team no longer exists. Refresh the team list and try again.');
    if (allTeams.some(team => team.number !== current.number && team.name.toLowerCase() === normalizedName.toLowerCase())) {
      throw new Error('A team with that name already exists. Choose a different name.');
    }
    current.name = normalizedName;
    const table = await getTable(client, TEAM_TABLE);
    const saved = await table.set(String(current.number), current);
    if (!saved) throw new Error('The team could not be renamed. Please try again.');
    return current;
  });
  await syncTeamSafely(client, renamed.number);
  return renamed;
}

async function addMembers(client, number, userIds) {
  if (!Array.isArray(userIds) || userIds.length < 1 || userIds.length > MAX_MEMBERS) {
    throw new Error('You can add one or two members per operation.');
  }
  const requestedIds = userIds.map(id => assertId(id, 'Member'));
  if (new Set(requestedIds).size !== requestedIds.length) throw new Error('The same member cannot be selected more than once.');
  const updated = await withTeamWriteLock(client, async () => {
    const teams = await listTeams(client);
    const team = teams.find(item => item.number === Number(number));
    if (!team) throw new Error('That team no longer exists. Refresh the team list and try again.');
    for (const memberId of requestedIds) {
      if (memberId === team.leaderId || team.members.includes(memberId)) throw new Error('A selected user is already a member of this team.');
      if (teams.some(other => other.number !== team.number && (other.leaderId === memberId || other.members.includes(memberId)))) {
        throw new Error('A selected user already belongs to another team.');
      }
    }
    if (team.members.length + requestedIds.length > MAX_MEMBERS) throw new Error('The team is full. The limit is a leader and two additional members.');
    team.members.push(...requestedIds);
    validateTeam(team);
    const table = await getTable(client, TEAM_TABLE);
    if (!await table.set(String(team.number), team)) throw new Error('The team could not be updated. Please try again.');
    return team;
  });
  await syncTeamSafely(client, updated.number);
  return updated;
}

async function addMember(client, number, userId) {
  return addMembers(client, number, [userId]);
}

async function removeMember(client, number, userId) {
  const memberId = assertId(userId, 'Member');
  return updateTeam(client, number, team => {
    if (memberId === team.leaderId) throw new Error('The leader cannot be removed as a regular member.');
    if (!team.members.includes(memberId)) throw new Error('That user is not a member of this team.');
    team.members = team.members.filter(id => id !== memberId);
    return team;
  });
}

async function changeLeader(client, number, userId) {
  const newLeaderId = assertId(userId, 'Leader');
  return updateTeam(client, number, team => {
    if (!team.members.includes(newLeaderId)) throw new Error('The new leader must already be a member of this team.');
    team.members = team.members.filter(id => id !== newLeaderId);
    team.members.push(team.leaderId);
    team.leaderId = newLeaderId;
    return team;
  });
}

async function recordPenalty(client, number, description, addedBy) {
  const text = String(description || '').trim().replace(/\s+/g, ' ');
  if (text.length < 3 || text.length > 500) throw new Error('Enter a penalty description between 3 and 500 characters.');
  const actorId = assertId(addedBy, 'Administrator');
  return updateTeam(client, number, team => {
    team.penaltyHistory = Array.isArray(team.penaltyHistory) ? team.penaltyHistory : [];
    team.penaltyHistory.push({ description: text, addedBy: actorId, createdAt: new Date() });
    return team;
  });
}

async function updateFinancial(client, number, field, value) {
  if (!['money', 'laundering', 'penalties'].includes(field)) throw new Error('Unknown financial field.');
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > Number.MAX_SAFE_INTEGER) {
    throw new Error(`${field} must be a valid non-negative number.`);
  }
  return updateTeam(client, number, team => ({ ...team, [field]: amount }));
}

async function changeXp(client, number, amount, operation) {
  const delta = Number(amount);
  if (!Number.isFinite(delta) || delta <= 0 || delta > Number.MAX_SAFE_INTEGER) {
    throw new Error('XP amount must be a positive number.');
  }
  if (!['add', 'remove'].includes(operation)) throw new Error('Unknown XP operation.');
  const updated = await withTeamWriteLock(client, async () => {
    const teamNumber = Number(number);
    if (!Number.isSafeInteger(teamNumber) || teamNumber < 1) throw new Error('That team number is invalid.');
    const table = await getTable(client, TEAM_TABLE);
    const key = String(teamNumber);
    const driver = client.db.driver;

    if (driver?.constructor?.name === 'MongoDBDriver') {
      const collection = driver.db.collection(TEAM_TABLE);
      const filter = operation === 'remove' ? { key, 'value.xp': { $gte: delta } } : { key };
      const result = await collection.findOneAndUpdate(filter, { $inc: { 'value.xp': operation === 'add' ? delta : -delta } }, { returnDocument: 'after' });
      const document = result?.value?.key ? result.value : result;
      if (!document?.value) {
        const current = await collection.findOne({ key });
        if (!current) throw new Error('That team no longer exists.');
        throw new Error('XP cannot become negative.');
      }
      table.cacheService?.delete(key);
      return normalizeTeam(document.value, key);
    }

    if (driver?.constructor?.name === 'SQLiteDriver') {
      const db = driver.db;
      const adjust = db.transaction(() => {
        const row = db.prepare('SELECT value FROM teams WHERE key = ?').get(key);
        if (!row) throw new Error('That team no longer exists.');
        const team = normalizeTeam(parseCounter(row.value), key);
        const xp = operation === 'add' ? team.xp + delta : team.xp - delta;
        if (!Number.isFinite(xp) || xp < 0) throw new Error('XP cannot become negative.');
        const updated = { ...team, xp };
        db.prepare('UPDATE teams SET value = ? WHERE key = ?').run(JSON.stringify(updated), key);
        return updated;
      });
      const updated = adjust.immediate();
      table.cacheService?.delete(key);
      return updated;
    }

    if (driver?.constructor?.name === 'MySQLDriver') {
      const connection = await driver.pool.getConnection();
      try {
        await connection.beginTransaction();
        const [rows] = await connection.execute('SELECT `value` FROM `teams` WHERE `key` = ? FOR UPDATE', [key]);
        if (!rows.length) throw new Error('That team no longer exists.');
        const team = normalizeTeam(parseCounter(rows[0].value), key);
        const xp = operation === 'add' ? team.xp + delta : team.xp - delta;
        if (!Number.isFinite(xp) || xp < 0) throw new Error('XP cannot become negative.');
        const updated = { ...team, xp };
        await connection.execute('UPDATE `teams` SET `value` = ? WHERE `key` = ?', [JSON.stringify(updated), key]);
        await connection.commit();
        table.cacheService?.delete(key);
        return updated;
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    }

    const team = await getTeam(client, teamNumber);
    if (!team) throw new Error('That team no longer exists.');
    const xp = operation === 'add' ? team.xp + delta : team.xp - delta;
    if (!Number.isFinite(xp) || xp < 0) throw new Error('XP cannot become negative.');
    const updated = { ...team, xp };
    if (!await table.set(key, updated)) throw new Error('The team XP could not be updated.');
    return updated;
  });
  await syncTeamSafely(client, updated.number);
  return updated;
}

async function deleteTeam(client, number, expectedRevision) {
  const teamNumber = Number(number);
  if (!Number.isSafeInteger(teamNumber) || teamNumber < 1) throw new Error('That team number is invalid.');
  const deletedTeam = await withTeamWriteLock(client, async () => {
    const team = await getTeam(client, teamNumber);
    if (!team) throw new Error('That team no longer exists. Refresh the team list and try again.');
    if (expectedRevision && teamRevision(team) !== expectedRevision) {
      throw new Error('This team changed after the delete confirmation was opened. Review the current team and confirm again.');
    }
    const table = await getTable(client, TEAM_TABLE);
    let cleanupTable = null;
    if (team.messageRef?.channelId && team.messageRef?.messageId) {
      cleanupTable = await getTable(client, 'teamMessageCleanup');
      const queued = await cleanupTable.set(String(teamNumber), { teamNumber, messageRef: team.messageRef, requestedAt: new Date() });
      if (!queued) throw new Error('The team message cleanup could not be queued. No team data was deleted.');
    }
    try {
      if (client.db.driver?.constructor?.name === 'MongoDBDriver') {
        const collection = client.db.driver.db.collection(TEAM_TABLE);
        const current = await collection.findOne({ key: String(teamNumber) });
        if (!current || teamRevision(normalizeTeam(current.value, String(teamNumber))) !== (expectedRevision || teamRevision(team))) {
          throw new Error('This team changed or was deleted during confirmation. Review the current team and confirm again.');
        }
        const result = await collection.deleteOne({ key: String(teamNumber), value: current.value });
        if (result.deletedCount !== 1) throw new Error('The team changed while it was being deleted. Confirm the current team again.');
      } else {
        const deleted = await table.delete(String(teamNumber));
        if (!deleted) throw new Error('The team could not be deleted. Please try again.');
      }
    } catch (error) {
      if (cleanupTable) await cleanupTable.delete(String(teamNumber)).catch(() => {});
      throw error;
    }
    table.cacheService?.delete(String(teamNumber));
    return team;
  });
  if (deletedTeam.messageRef) {
    await require('./teamMessages').cleanupDeletedTeamMessage(client, teamNumber, deletedTeam.messageRef);
  }
  return deletedTeam;
}

module.exports = {
  MAX_MEMBERS,
  TEAM_TABLE,
  addMember,
  addMembers,
  changeLeader,
  changeXp,
  createTeam,
  deleteTeam,
  getTeam,
  listTeams,
  normalizeTeamName,
  removeMember,
  recordPenalty,
  renameTeam,
  teamRevision,
  updateFinancial,
  withTeamWriteLock,
};
