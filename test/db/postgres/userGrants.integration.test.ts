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

import { describe, expect, it } from 'vitest';
import { Client } from 'pg';
import * as sink from '../../../src/db/postgres';
import { Repo, User } from '../../../src/db/types';
import { defineUserGrantsContract } from '../userGrants.contract';

describe.runIf(process.env.RUN_POSTGRES_TESTS === 'true')('PostgreSQL user grants', () => {
  defineUserGrantsContract('PostgreSQL user grants on delete and rename', sink);

  describe('rename with a grant committed while the grants are moving', () => {
    const OLD = 'rename-race-alice';
    const NEW = 'rename-race-alicia';

    it('keeps the grant for the renamed user', async () => {
      const one = await sink.createRepo(
        new Repo('race', 'race-one', 'https://example.com/race/one.git', {
          canPush: [],
          canAuthorise: [],
        }),
      );
      const two = await sink.createRepo(
        new Repo('race', 'race-two', 'https://example.com/race/two.git', {
          canPush: [],
          canAuthorise: [],
        }),
      );
      await sink.createUser(
        new User(OLD, 'hashed-password', {}, `${OLD}@example.com`, false, null),
      );
      await sink.addUserCanPush(one._id as string, OLD);
      const alice = await sink.findUser(OLD);

      // Commit a grant to the old name from another connection right after the
      // rename's first grant statement, as a concurrent grant whose user check
      // ran before the rename would.
      const proto = Client.prototype as unknown as { query: (...args: unknown[]) => unknown };
      const original = proto.query;
      let injected = false;
      proto.query = function (this: unknown, ...args: unknown[]) {
        const result = original.apply(this, args);
        const [text, values] = args;
        if (
          injected ||
          !(result instanceof Promise) ||
          typeof text !== 'string' ||
          !text.includes('repo_users') ||
          !Array.isArray(values) ||
          values[0] !== OLD
        ) {
          return result;
        }
        injected = true;
        return (result as Promise<unknown>).then(async (rows) => {
          await sink.addUserCanPush(two._id as string, OLD);
          return rows;
        });
      };
      try {
        await sink.updateUser({ _id: alice?._id, username: NEW });
      } finally {
        proto.query = original;
      }

      expect(injected).toBe(true);
      expect((await sink.getRepoById(one._id as string))?.users?.canPush).toEqual([NEW]);
      expect((await sink.getRepoById(two._id as string))?.users?.canPush).toEqual([NEW]);
    });
  });
});
