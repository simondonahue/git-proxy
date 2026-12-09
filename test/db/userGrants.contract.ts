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

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { removeOrphanedRepoGrants } from '../../src/db/migrations/removeOrphanedRepoGrants';
import { Repo, User } from '../../src/db/types';
import type { Sink } from '../../src/db/types';

type GrantsSink = Pick<
  Sink,
  | 'createUser'
  | 'deleteUser'
  | 'updateUser'
  | 'findUser'
  | 'getUsers'
  | 'createRepo'
  | 'getRepos'
  | 'getRepoById'
  | 'deleteRepo'
  | 'updateRepo'
  | 'addUserCanPush'
  | 'addUserCanAuthorise'
  | 'removeUserCanPush'
  | 'removeUserCanAuthorise'
>;

const ALICE = 'grants-alice';
const BOB = 'grants-bob';
const ALICIA = 'grants-alicia';
const GHOST = 'grants-ghost';
const USERNAMES = [ALICE, BOB, ALICIA, GHOST];
const URLS = ['https://example.com/grants/one.git', 'https://example.com/grants/two.git'];

const newUser = (username: string): User =>
  new User(username, 'hashed-password', {}, `${username}@example.com`, false, null);

type Grants = { canPush: string[]; canAuthorise: string[] };

/**
 * Shared scenarios for repo grants when a user is deleted or renamed, and for
 * the one-time orphaned-grant cleanup. Every backend runs the same operations
 * with the same inputs and must produce the same grants.
 */
export const defineUserGrantsContract = (name: string, sink: GrantsSink): void => {
  describe(name, () => {
    let repoIds: string[] = [];

    const cleanup = async () => {
      for (const repo of await sink.getRepos()) {
        if (repo._id && URLS.includes(repo.url)) await sink.deleteRepo(repo._id);
      }
      for (const username of USERNAMES) await sink.deleteUser(username);
    };

    const grantsOf = async (repoId: string): Promise<Grants> => {
      const repo = await sink.getRepoById(repoId);
      return {
        canPush: [...(repo?.users?.canPush ?? [])].sort(),
        canAuthorise: [...(repo?.users?.canAuthorise ?? [])].sort(),
      };
    };

    const allGrants = async (): Promise<Grants[]> => Promise.all(repoIds.map(grantsOf));

    beforeEach(async () => {
      await cleanup();
      repoIds = [];
      for (const [i, url] of URLS.entries()) {
        const repo = await sink.createRepo(
          new Repo('grants', `grants-repo-${i}`, url, { canPush: [], canAuthorise: [] }),
        );
        repoIds.push(repo._id as string);
      }
    });
    afterEach(cleanup);

    it('removes a deleted user from both roles on every repo, case-insensitively', async () => {
      const [one, two] = repoIds;
      await sink.createUser(newUser(ALICE));
      await sink.createUser(newUser(BOB));
      await sink.addUserCanPush(one, ALICE);
      await sink.addUserCanAuthorise(one, ALICE);
      await sink.addUserCanPush(two, ALICE);
      await sink.addUserCanAuthorise(two, ALICE);
      await sink.addUserCanPush(one, BOB);
      await sink.addUserCanAuthorise(two, BOB);

      await sink.deleteUser(ALICE.toUpperCase());

      expect(await sink.findUser(ALICE)).toBeNull();
      expect(await allGrants()).toEqual([
        { canPush: [BOB], canAuthorise: [] },
        { canPush: [], canAuthorise: [BOB] },
      ]);
    });

    it('gives a re-created account none of the deleted account grants until re-granted', async () => {
      const [one] = repoIds;
      await sink.createUser(newUser(ALICE));
      await sink.addUserCanPush(one, ALICE);
      await sink.addUserCanAuthorise(one, ALICE);

      await sink.deleteUser(ALICE);
      const afterDelete = await allGrants();
      // A repeated delete succeeds and changes nothing.
      await sink.deleteUser(ALICE);
      expect(await allGrants()).toEqual(afterDelete);

      await sink.createUser(newUser(ALICE));
      expect(await grantsOf(one)).toEqual({ canPush: [], canAuthorise: [] });

      // Explicit re-granting still works.
      await sink.addUserCanPush(one, ALICE);
      expect(await grantsOf(one)).toEqual({ canPush: [ALICE], canAuthorise: [] });
    });

    it('moves grants to the new name when a user is renamed', async () => {
      const [one, two] = repoIds;
      await sink.createUser(newUser(ALICE));
      await sink.createUser(newUser(BOB));
      await sink.addUserCanPush(one, ALICE);
      await sink.addUserCanAuthorise(one, ALICE);
      await sink.addUserCanAuthorise(two, ALICE);
      await sink.addUserCanPush(one, BOB);
      // The new name already holds one of the grants; it must not be duplicated.
      await sink.addUserCanAuthorise(two, ALICIA);

      const alice = await sink.findUser(ALICE);
      await sink.updateUser({ _id: alice?._id, username: ALICIA.toUpperCase() });

      expect(await sink.findUser(ALICE)).toBeNull();
      expect((await sink.findUser(ALICIA))?._id).toEqual(alice?._id);
      expect(await allGrants()).toEqual([
        { canPush: [ALICIA, BOB].sort(), canAuthorise: [ALICIA] },
        { canPush: [], canAuthorise: [ALICIA] },
      ]);
    });

    it('rejects a rename onto another user name and moves no grants', async () => {
      const [one] = repoIds;
      await sink.createUser(newUser(ALICE));
      await sink.createUser(newUser(BOB));
      await sink.addUserCanPush(one, ALICE);
      await sink.addUserCanAuthorise(one, BOB);
      const before = await allGrants();

      const alice = await sink.findUser(ALICE);
      await expect(sink.updateUser({ _id: alice?._id, username: BOB })).rejects.toThrow();

      expect(await sink.findUser(ALICE)).not.toBeNull();
      expect(await allGrants()).toEqual(before);
    });

    it('removes only orphaned grants in the one-time cleanup, and a re-run changes nothing', async () => {
      const [one, two] = repoIds;
      await sink.createUser(newUser(ALICE));
      await sink.createUser(newUser(BOB));
      await sink.addUserCanPush(one, ALICE);
      await sink.addUserCanPush(one, GHOST);
      await sink.addUserCanAuthorise(one, GHOST);
      await sink.addUserCanAuthorise(one, BOB);
      await sink.addUserCanAuthorise(two, ALICIA);

      await removeOrphanedRepoGrants.up(sink as unknown as Sink);

      const afterCleanup = await allGrants();
      expect(afterCleanup).toEqual([
        { canPush: [ALICE], canAuthorise: [BOB] },
        { canPush: [], canAuthorise: [] },
      ]);

      await removeOrphanedRepoGrants.up(sink as unknown as Sink);
      expect(await allGrants()).toEqual(afterCleanup);
    });
  });
};
