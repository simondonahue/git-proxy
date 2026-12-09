/**
 * Copyright 2026 GitProxy Contributors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import Datastore from '@seald-io/nedb';
import _ from 'lodash';

import { Repo, RepoQuery } from '../types';
import { toClass } from '../helper';
import { handleErrorAndLog } from '../../utils/errors';

const COMPACTION_INTERVAL = 1000 * 60 * 60 * 24; // once per day

// export for testing purposes
export let db: Datastore;
if (process.env.NODE_ENV === 'test') {
  db = new Datastore({ inMemoryOnly: true, autoload: true });
} else {
  db = new Datastore({ filename: './.data/db/repos.db', autoload: true });
}
try {
  db.ensureIndex({ fieldName: 'url', unique: true });
} catch (error: unknown) {
  handleErrorAndLog(
    error,
    'Failed to build a unique index of Repository URLs. Please check your database file for duplicate entries or delete the duplicate through the UI and restart. ',
  );
}

db.ensureIndex({ fieldName: 'name', unique: false });
db.setAutocompactionInterval(COMPACTION_INTERVAL);

export const getRepos = async (query: Partial<RepoQuery> = {}): Promise<Repo[]> => {
  if (query?.name) {
    query.name = query.name.toLowerCase();
  }
  return new Promise<Repo[]>((resolve, reject) => {
    db.find(query, (err: Error, docs: Repo[]) => {
      // ignore for code coverage as neDB rarely returns errors even for an invalid query
      /* istanbul ignore if */
      if (err) {
        reject(err);
      } else {
        resolve(
          _.chain(docs)
            .map((x) => toClass(x, Repo.prototype))
            .value(),
        );
      }
    });
  });
};

export const getRepo = async (name: string): Promise<Repo | null> => {
  return new Promise<Repo | null>((resolve, reject) => {
    db.findOne({ name: name.toLowerCase() }, (err: Error | null, doc: Repo) => {
      // ignore for code coverage as neDB rarely returns errors even for an invalid query
      /* istanbul ignore if */
      if (err) {
        reject(err);
      } else {
        resolve(doc ? toClass(doc, Repo.prototype) : null);
      }
    });
  });
};

export const getRepoByUrl = async (repoURL: string): Promise<Repo | null> => {
  return new Promise<Repo | null>((resolve, reject) => {
    db.findOne({ url: repoURL }, (err: Error | null, doc: Repo) => {
      // ignore for code coverage as neDB rarely returns errors even for an invalid query
      /* istanbul ignore if */
      if (err) {
        reject(err);
      } else {
        resolve(doc ? toClass(doc, Repo.prototype) : null);
      }
    });
  });
};

export const getRepoById = async (_id: string): Promise<Repo | null> => {
  return new Promise<Repo | null>((resolve, reject) => {
    db.findOne({ _id: _id }, (err: Error | null, doc: Repo) => {
      // ignore for code coverage as neDB rarely returns errors even for an invalid query
      /* istanbul ignore if */
      if (err) {
        reject(err);
      } else {
        resolve(doc ? toClass(doc, Repo.prototype) : null);
      }
    });
  });
};

export const createRepo = async (repo: Repo): Promise<Repo> => {
  const now = new Date().toISOString();
  if (!repo.dateCreated) repo.dateCreated = now;
  if (!repo.lastModified) repo.lastModified = now;

  return new Promise<Repo>((resolve, reject) => {
    db.insert(repo, (err, doc) => {
      // ignore for code coverage as neDB rarely returns errors even for an invalid query
      /* istanbul ignore if */
      if (err) {
        reject(err);
      } else {
        resolve(toClass(doc, Repo.prototype));
      }
    });
  });
};

export const updateRepo = async (repo: Partial<Repo>): Promise<void> => {
  const { _id, ...fields } = repo;
  const set: Record<string, unknown> = {};
  const unset: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) unset[key] = true;
    else set[key] = value;
  }
  const modifier: Record<string, unknown> = {};
  if (Object.keys(set).length > 0) modifier.$set = set;
  if (Object.keys(unset).length > 0) modifier.$unset = unset;

  return new Promise<void>((resolve, reject) => {
    if (Object.keys(modifier).length === 0) {
      resolve();
      return;
    }
    db.update({ _id: _id }, modifier, { multi: false, upsert: false }, (err) => {
      /* istanbul ignore if */
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
};

// Grants change through $addToSet/$pull on the stored document rather than by
// writing back a copy read earlier, so a concurrent grant change (such as a
// user delete removing its grants) is never overwritten by stale arrays.
const updateRepoGrants = (_id: string, modifier: Record<string, unknown>): Promise<void> => {
  return new Promise<void>((resolve, reject) => {
    db.update({ _id: _id }, modifier, { multi: false, upsert: false }, (err, numAffected) => {
      // ignore for code coverage as neDB rarely returns errors even for an invalid query
      /* istanbul ignore if */
      if (err) {
        reject(err);
      } else if (numAffected === 0) {
        reject(new Error('Repo not found'));
      } else {
        resolve();
      }
    });
  });
};

export const addUserCanPush = (_id: string, user: string): Promise<void> =>
  updateRepoGrants(_id, {
    $addToSet: { 'users.canPush': user.toLowerCase() },
    $set: { lastModified: new Date().toISOString() },
  });

export const addUserCanAuthorise = (_id: string, user: string): Promise<void> =>
  updateRepoGrants(_id, {
    $addToSet: { 'users.canAuthorise': user.toLowerCase() },
    $set: { lastModified: new Date().toISOString() },
  });

export const removeUserCanAuthorise = (_id: string, user: string): Promise<void> =>
  updateRepoGrants(_id, {
    $pull: { 'users.canAuthorise': user.toLowerCase() },
    $set: { lastModified: new Date().toISOString() },
  });

export const removeUserCanPush = (_id: string, user: string): Promise<void> =>
  updateRepoGrants(_id, {
    $pull: { 'users.canPush': user.toLowerCase() },
    $set: { lastModified: new Date().toISOString() },
  });

export const deleteRepo = async (_id: string): Promise<void> => {
  return new Promise<void>((resolve, reject) => {
    db.remove({ _id: _id }, (err) => {
      // ignore for code coverage as neDB rarely returns errors even for an invalid query
      /* istanbul ignore if */
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
};

// Rewrites `from` in both roles on every repo that grants it: removed when `to`
// is null, otherwise replaced by `to` without duplicating an existing grant.
// Each repo changes in one $pull/$addToSet update, so concurrent grant changes
// to the same repo are kept.
const rewriteUserGrants = async (from: string, to: string | null): Promise<void> => {
  const repos = await getRepos();
  for (const repo of repos) {
    const fields = (['canPush', 'canAuthorise'] as const)
      .filter((role) => (repo.users?.[role] ?? []).includes(from))
      .map((role) => `users.${role}`);
    if (fields.length === 0) {
      continue;
    }
    const modifier: Record<string, unknown> = {
      $pull: Object.fromEntries(fields.map((field) => [field, from])),
      $set: { lastModified: new Date().toISOString() },
    };
    if (to !== null) {
      modifier.$addToSet = Object.fromEntries(fields.map((field) => [field, to]));
    }
    await new Promise<void>((resolve, reject) => {
      db.update({ _id: repo._id }, modifier, { multi: false, upsert: false }, (err) => {
        /* istanbul ignore if */
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });
  }
};

export const removeUserFromAllRepos = (user: string): Promise<void> =>
  rewriteUserGrants(user.toLowerCase(), null);

export const renameUserInAllRepos = async (from: string, to: string): Promise<void> => {
  from = from.toLowerCase();
  to = to.toLowerCase();
  if (from === to) return;
  await rewriteUserGrants(from, to);
};
