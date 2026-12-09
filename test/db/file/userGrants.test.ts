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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as sink from '../../../src/db/file';
import * as repoModule from '../../../src/db/file/repo';
import * as usersModule from '../../../src/db/file/users';
import { grantRepoRoleToUser } from '../../../src/db/userGrants';
import { Repo, User } from '../../../src/db/types';

const ALICE = 'nedb-grants-alice';
const REPO_URL = 'https://example.com/grants/nedb-delete.git';

const BOB = 'nedb-grants-bob';

type Callback = (err: Error | null) => void;

describe('NeDB user delete and repo grants', () => {
  let repoId: string;

  const cleanup = async () => {
    for (const repo of await sink.getRepos()) {
      if (repo._id && repo.url === REPO_URL) await sink.deleteRepo(repo._id);
    }
    await sink.deleteUser(ALICE);
  };

  beforeEach(async () => {
    await cleanup();
    const repo = await sink.createRepo(
      new Repo('grants', 'nedb-delete', REPO_URL, { canPush: [], canAuthorise: [] }),
    );
    repoId = repo._id as string;
    await sink.createUser(
      new User(ALICE, 'hashed-password', {}, `${ALICE}@example.com`, false, null),
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await cleanup();
  });

  it('keeps the user and their grants when removing the grants fails', async () => {
    await sink.addUserCanPush(repoId, ALICE);
    vi.spyOn(repoModule.db, 'update').mockImplementationOnce(((
      _query: unknown,
      _modifier: unknown,
      _options: unknown,
      callback: Callback,
    ) => callback(new Error('repos unavailable'))) as never);

    await expect(sink.deleteUser(ALICE)).rejects.toThrow('repos unavailable');

    expect(await sink.findUser(ALICE)).not.toBeNull();
    expect((await sink.getRepoById(repoId))?.users.canPush).toEqual([ALICE]);
  });

  it('removes a grant written after the first sweep but before the account is removed', async () => {
    const remove = usersModule.db.remove.bind(usersModule.db);
    let granted: boolean | undefined;
    vi.spyOn(usersModule.db, 'remove').mockImplementationOnce(((
      query: unknown,
      callback: Callback,
    ) => {
      grantRepoRoleToUser(sink, repoId, ALICE, 'canPush').then((result) => {
        granted = result;
        remove(query as never, callback as never);
      }, callback);
    }) as never);

    await sink.deleteUser(ALICE);

    expect(granted).toBe(true);
    expect(await sink.findUser(ALICE)).toBeNull();
    expect((await sink.getRepoById(repoId))?.users).toEqual({ canPush: [], canAuthorise: [] });
  });

  it('does not restore a deleted user grant when another user is granted at the same time', async () => {
    await sink.addUserCanPush(repoId, ALICE);
    const update = repoModule.db.update.bind(repoModule.db);
    // The delete runs to completion just before the other grant is stored.
    vi.spyOn(repoModule.db, 'update').mockImplementationOnce(((
      query: unknown,
      modifier: unknown,
      options: unknown,
      callback: Callback,
    ) => {
      sink
        .deleteUser(ALICE)
        .then(
          () => update(query as never, modifier as never, options as never, callback as never),
          callback,
        );
    }) as never);

    await sink.addUserCanPush(repoId, BOB);

    expect(await sink.findUser(ALICE)).toBeNull();
    expect((await sink.getRepoById(repoId))?.users.canPush).toEqual([BOB]);
  });
});
