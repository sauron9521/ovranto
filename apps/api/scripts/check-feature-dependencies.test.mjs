import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'vitest';

import { checkFeatureDependencies } from './check-feature-dependencies.mjs';

function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), 'gym-feature-deps-'));
  const write = (path, source) => {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, source);
  };
  const module = (name, source = 'export class FeatureModule {}') => {
    write('src/core/' + name + '/' + name + '.module.ts', source);
  };
  const source = (moduleName, path, content) => {
    write('src/core/' + moduleName + '/' + path, content);
  };

  try {
    run({
      write,
      module,
      source,
      check: (options = { checkLegacyUsage: false }) => checkFeatureDependencies(root, options),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('accepts a dependency-free feature and missing optional domain folders', () => {
  fixture(({ module, check }) => {
    module('one');
    assert.deepEqual(check(), []);
  });
});

test('allows a Nest dependency and its runtime service contract', () => {
  fixture(({ module, source, check }) => {
    module(
      'first',
      "import { SecondModule } from '#core/second/second.module';\nexport class FirstModule {}",
    );
    module('second', '@Module({ exports: [SecondService] }) export class SecondModule {}');
    source(
      'first',
      'services/first.service.ts',
      "import { SecondService } from '#core/second/services/second.service';",
    );
    assert.deepEqual(check(), []);
  });
});

test('type-only cycles are not runtime cycles, including inline type imports', () => {
  fixture(({ module, source, check }) => {
    module('first');
    module('second');
    source(
      'first',
      'types/first.types.ts',
      "import type { Second } from '#core/second/types/second.types';",
    );
    source(
      'second',
      'types/second.types.ts',
      "import { type First } from '#core/first/types/first.types';",
    );
    assert.deepEqual(check(), []);
  });
});

test('a runtime service edge and reverse type-only import are allowed', () => {
  fixture(({ module, source, check }) => {
    module('first', "import { SecondModule } from '#core/second/second.module';");
    module('second', '@Module({ exports: [SecondService] }) export class SecondModule {}');
    source(
      'first',
      'services/first.service.ts',
      "import { SecondService } from '#core/second/services/second.service';",
    );
    source(
      'second',
      'types/second.types.ts',
      "import type { FirstDto } from '#core/first/types/first.types';",
    );
    assert.deepEqual(check(), []);
  });
});

test('rejects a Nest module circular dependency', () => {
  fixture(({ module, check }) => {
    module('first', "import { SecondModule } from '#core/second/second.module';");
    module('second', "import { FirstModule } from '#core/first/first.module';");
    const problems = check().join('\n');
    assert.match(problems, /Nest module dependency cycle: first -> second -> first/);
    assert.match(problems, /Runtime feature dependency cycle: first -> second -> first/);
  });
});

test('detects a runtime cycle through domain services', () => {
  fixture(({ module, source, check }) => {
    module('first', "import { SecondModule } from '#core/second/second.module';");
    module('second', "import { ThirdModule } from '#core/third/third.module';");
    module('third', "import { FirstModule } from '#core/first/first.module';");
    source(
      'first',
      'services/first.service.ts',
      "import { SecondService } from '#core/second/services/second.service';",
    );
    source(
      'second',
      'services/second.service.ts',
      "import { ThirdService } from '#core/third/services/third.service';",
    );
    source(
      'third',
      'services/third.service.ts',
      "import { FirstService } from '#core/first/services/first.service';",
    );
    assert.match(
      check().join('\n'),
      /Runtime feature dependency cycle: first -> second -> third -> first/,
    );
  });
});

test('forbids imports of another feature controller and private repository', () => {
  fixture(({ module, source, check }) => {
    module('first', "import { SecondModule } from '#core/second/second.module';");
    module('second');
    source(
      'first',
      'services/first.service.ts',
      "import { SecondController } from '#core/second/controllers/second.controller';\n" +
        "import { SecondRepository } from '#core/second/repositories/second.repository';",
    );
    const issues = check().join('\n');
    assert.match(issues, /private cross-feature import.*controllers\/second.controller/);
    assert.match(issues, /private cross-feature import.*repositories\/second.repository/);
  });
});

test('Workouts imports public Exercises read contracts, never private policy or select', () => {
  fixture(({ module, source, check }) => {
    module('exercises');
    module('workouts', "import { ExercisesModule } from '#core/exercises/exercises.module';");
    source(
      'workouts',
      'repositories/workout-creation.repository.ts',
      "import { buildExerciseVisibilityWhere, workoutExerciseReferenceSelect } from '#core/exercises/public-api';",
    );
    assert.deepEqual(check(), []);

    for (const internal of ['policies/exercise-access.policy', 'selects/exercise.select']) {
      source(
        'workouts',
        'repositories/workout-creation.repository.ts',
        "import { internalContract } from '#core/exercises/" + internal + "';",
      );
      assert.match(check().join('\\n'), /private cross-feature import/);
    }

    source(
      'workouts',
      'repositories/workout-creation.repository.ts',
      "import { buildExerciseVisibilityWhere, workoutExerciseReferenceSelect } from '#core/exercises/public-api';",
    );
    assert.deepEqual(check(), []);
  });
});

test('Workout Analytics uses the public Workouts athlete policy, not private internals', () => {
  fixture(({ module, source, check }) => {
    module('workout-analytics');
    module('workouts');
    source(
      'workout-analytics',
      'services/workout-analytics.service.ts',
      "import { assertWorkoutAthlete } from '#core/workouts/public-api';",
    );
    assert.deepEqual(check(), []);

    source(
      'workout-analytics',
      'services/workout-analytics.service.ts',
      "import { assertWorkoutAthlete } from '#core/workouts/policies/workout-access.policy';",
    );
    assert.match(check().join(' '), /private cross-feature import/);

    source(
      'workout-analytics',
      'services/workout-analytics.service.ts',
      "import type { WorkoutActor } from '#core/workouts/types/workout.types';",
    );
    assert.deepEqual(check(), []);
  });
});

test('UsersRepository is private to Users, including Trainer–Athletes and Auth imports', () => {
  fixture(({ module, source, check }) => {
    module(
      'authentication',
      "import { AccountsModule } from '#core/accounts/accounts.module';\n" +
        '@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
    );
    module(
      'trainer-athlete-relationships',
      "import { AccountsModule } from '#core/accounts/accounts.module';\n" +
        '@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
    );
    module(
      'accounts',
      '@Module({ exports: [ACCOUNT_CAPABILITIES_READER, UsersAuthFacade] }) export class AccountsModule {}',
    );
    source(
      'authentication',
      'services/credentials.service.ts',
      "import { UsersAuthFacade } from '#core/accounts/public-api';",
    );
    source(
      'trainer-athlete-relationships',
      'services/relationship.service.ts',
      "import { ACCOUNT_CAPABILITIES_READER } from '#core/accounts/public-api';",
    );
    assert.deepEqual(check(), []);

    source(
      'authentication',
      'services/credentials.service.ts',
      "import { UsersRepository } from '#core/accounts/repositories/users.repository';",
    );
    assert.match(check().join('\n'), /private cross-feature import/);
    source(
      'authentication',
      'services/credentials.service.ts',
      "import { UsersAuthFacade } from '#core/accounts/public-api';",
    );

    source(
      'trainer-athlete-relationships',
      'services/relationship.service.ts',
      "import { UsersRepository } from '#core/accounts/repositories/users.repository';",
    );
    assert.match(check().join('\n'), /private cross-feature import/);

    source(
      'trainer-athlete-relationships',
      'services/relationship.service.ts',
      "import type { UsersRepository } from '#core/accounts/repositories/users.repository';",
    );
    assert.match(check().join('\n'), /private cross-feature import/);

    source(
      'trainer-athlete-relationships',
      'services/relationship.service.ts',
      "import { ACCOUNT_CAPABILITIES_READER } from '#core/accounts/public-api';",
    );
    assert.deepEqual(check(), []);
  });
});

test('Users public-api is stable but direct cross-feature capability policy imports are private', () => {
  fixture(({ module, source, check }) => {
    const consumers = [
      ['trainer-athlete-relationships', 'repositories/trainer-athletes.repository.ts'],
      ['training-programs', 'repositories/training-program-assignment.repository.ts'],
    ];
    module('accounts');
    for (const [consumer, repository] of consumers) {
      module(
        consumer,
        "import { AccountsModule } from '#core/accounts/accounts.module';\n" +
          '@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
      );
      source(
        consumer,
        repository,
        "import { deriveAccountCapabilities } from '#core/accounts/public-api';",
      );
    }

    assert.deepEqual(check(), []);

    for (const [consumer, repository] of consumers) {
      source(
        consumer,
        repository,
        "import { deriveAccountCapabilities } from '#core/accounts/policies/account-capabilities.policy';",
      );
      const diagnostics = check().join('\n');
      assert.match(diagnostics, /private cross-feature import/);
      source(
        consumer,
        repository,
        "import { deriveAccountCapabilities } from '#core/accounts/public-api';",
      );
    }

    assert.deepEqual(check(), []);
  });
});

test('cross-feature service imports require an explicit Nest module export', () => {
  fixture(({ module, source, check }) => {
    module('first', "import { SecondModule } from '#core/second/second.module';");
    module('second', '@Module({ providers: [SecondService] }) export class SecondModule {}');
    source(
      'first',
      'services/first.service.ts',
      "import { SecondService } from '#core/second/services/second.service';",
    );
    assert.match(check().join(' '), /provider 'SecondService' is not exported by second.module.ts/);

    module(
      'second',
      '@Module({ providers: [SecondService], exports: [SecondService] }) export class SecondModule {}',
    );
    assert.deepEqual(check(), []);
  });
});

test('provider export checks recognize import aliases but ignore type-only imports', () => {
  fixture(({ module, source, check }) => {
    module('first', "import { SecondModule } from '#core/second/second.module';");
    module('second', '@Module({ exports: [OtherService] }) export class SecondModule {}');
    source(
      'first',
      'services/first.service.ts',
      "import { SecondService as Alias } from '#core/second/services/second.service';",
    );
    assert.match(check().join(' '), /provider 'SecondService' is not exported by second.module.ts/);

    source(
      'first',
      'services/first.service.ts',
      "import { type SecondService } from '#core/second/services/second.service';",
    );
    assert.deepEqual(check(), []);
  });
});

test('local constructor-injected feature classes must be registered as providers', () => {
  fixture(({ module, source, check }) => {
    module(
      'first',
      '@Module({ providers: [FirstService, HelperService], controllers: [FirstController], exports: [FirstService] }) export class FirstModule {}',
    );
    source(
      'first',
      'services/first.service.ts',
      '@Injectable() export class FirstService { constructor(private readonly helper: HelperService, private readonly db: PrismaService) {} }',
    );
    source('first', 'services/helper.service.ts', '@Injectable() export class HelperService {}');
    source(
      'first',
      'controllers/first.controller.ts',
      '@Controller() export class FirstController { constructor(private readonly service: FirstService) {} }',
    );
    assert.deepEqual(check(), []);

    module(
      'first',
      '@Module({ providers: [FirstService], controllers: [FirstController], exports: [FirstService] }) export class FirstModule {}',
    );
    assert.match(
      check().join(' '),
      /FirstService injects local HelperService missing from providers/,
    );
  });
});

test('locally declared exported services must also be provided in their Nest module', () => {
  fixture(({ module, source, check }) => {
    module(
      'first',
      '@Module({ providers: [], exports: [FirstService] }) export class FirstModule {}',
    );
    source('first', 'services/first.service.ts', '@Injectable() export class FirstService {}');
    assert.match(check().join(' '), /local export FirstService is missing from providers/);
    module(
      'first',
      '@Module({ providers: [FirstService], exports: [FirstService] }) export class FirstModule {}',
    );
    assert.deepEqual(check(), []);
  });
});

test('local injection guard excludes explicit tokens, optional and nonlocal dependencies', () => {
  fixture(({ module, source, check }) => {
    module('first', '@Module({ providers: [FirstService] }) export class FirstModule {}');
    source(
      'first',
      'services/first.service.ts',
      "@Injectable() export class FirstService { constructor(@Inject('TOKEN') private readonly explicit: TokenService, @Optional() private readonly optional: OptionalService, private readonly external: PrismaService) {} }",
    );
    source('first', 'services/token.service.ts', '@Injectable() export class TokenService {}');
    source(
      'first',
      'services/optional.service.ts',
      '@Injectable() export class OptionalService {}',
    );
    assert.deepEqual(check(), []);
  });
});

test('rejects direct self-injection of a registered Nest provider', () => {
  fixture(({ module, source, check }) => {
    module('first', '@Module({ providers: [FirstService] }) export class FirstModule {}');
    source(
      'first',
      'services/first.service.ts',
      '@Injectable() export class FirstService { constructor(private readonly self: FirstService) {} }',
    );
    assert.match(
      check().join(' '),
      /first\.module\.ts: Nest provider injection cycle: FirstService -> FirstService/,
    );
  });
});

test('rejects two-provider and three-provider local constructor injection cycles', () => {
  fixture(({ module, source, check }) => {
    module(
      'first',
      '@Module({ providers: [FirstService, SecondService, ThirdService] }) export class FirstModule {}',
    );
    source(
      'first',
      'services/first.service.ts',
      '@Injectable() export class FirstService { constructor(private readonly second: SecondService) {} }',
    );
    source(
      'first',
      'services/second.service.ts',
      '@Injectable() export class SecondService { constructor(private readonly first: FirstService) {} }',
    );
    source('first', 'services/third.service.ts', '@Injectable() export class ThirdService {}');

    assert.match(
      check().join(' '),
      /Nest provider injection cycle: FirstService -> SecondService -> FirstService/,
    );

    source(
      'first',
      'services/second.service.ts',
      '@Injectable() export class SecondService { constructor(private readonly third: ThirdService) {} }',
    );
    source(
      'first',
      'services/third.service.ts',
      '@Injectable() export class ThirdService { constructor(private readonly first: FirstService) {} }',
    );
    assert.match(
      check().join(' '),
      /Nest provider injection cycle: FirstService -> SecondService -> ThirdService -> FirstService/,
    );

    source('first', 'services/third.service.ts', '@Injectable() export class ThirdService {}');
    assert.deepEqual(check(), []);
  });
});

test('skips explicit and optional injection edges when detecting provider cycles', () => {
  fixture(({ module, source, check }) => {
    module(
      'first',
      '@Module({ providers: [FirstService, SecondService] }) export class FirstModule {}',
    );
    source(
      'first',
      'services/first.service.ts',
      "@Injectable() export class FirstService { constructor(@Inject('TOKEN') private readonly viaToken: SecondService, @Optional() private readonly maybe: SecondService) {} }",
    );
    source(
      'first',
      'services/second.service.ts',
      '@Injectable() export class SecondService { constructor(private readonly first: FirstService) {} }',
    );
    assert.deepEqual(check(), []);
  });
});

test('rejects runtime provider injection if Nest module dependency is absent', () => {
  fixture(({ module, source, check }) => {
    module('first');
    module('second', '@Module({ exports: [SecondService] }) export class SecondModule {}');
    source(
      'first',
      'services/first.service.ts',
      "import { SecondService } from '#core/second/services/second.service';",
    );
    assert.match(check().join('\n'), /requires its Nest module in first.module.ts/);
  });
});

test('rejects cross-feature relative imports and unknown features', () => {
  fixture(({ module, source, check }) => {
    module('first');
    module('second');
    source(
      'first',
      'services/first.service.ts',
      "import { SecondService } from '../../second/services/second.service.js';\n" +
        "import { Ghost } from '#core/ghost/types/ghost.types';",
    );
    const problems = check().join('\n');
    assert.match(problems, /cross-feature relative import/);
    assert.match(problems, /unknown feature 'ghost'/);
  });
});

test('test files can import cross-feature internals for integration testing', () => {
  fixture(({ module, source, check }) => {
    module('first');
    module('second');
    source(
      'first',
      'test/example.spec.ts',
      "import { OtherController } from '#core/second/controllers/other.controller';",
    );
    assert.deepEqual(check(), []);
  });
});

test('reports missing feature modules without loading application dependencies', () => {
  const root = mkdtempSync(join(tmpdir(), 'gym-feature-deps-empty-'));
  try {
    assert.match(checkFeatureDependencies(root).join('\n'), /feature directory is missing/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a type-only re-export cycle is not a runtime feature cycle', () => {
  fixture(({ module, source, check }) => {
    module('first');
    module('second');
    source(
      'first',
      'types/first.types.ts',
      "export type { Second } from '#core/second/types/second.types';",
    );
    source(
      'second',
      'types/second.types.ts',
      "export { type First } from '#core/first/types/first.types';",
    );
    assert.deepEqual(check(), []);
  });
});

test('runtime re-exports contribute to a feature dependency cycle', () => {
  fixture(({ module, source, check }) => {
    module('first');
    module('second');
    source('first', 'types/index.ts', "export * from '#core/second/types/index';");
    source('second', 'types/index.ts', "export { Runtime } from '#core/first/types/index';");
    assert.match(check().join('\n'), /Runtime feature dependency cycle: first -> second -> first/);
  });
});

test('an import type query does not add a runtime cycle', () => {
  fixture(({ module, source, check }) => {
    module('first');
    module('second');
    source(
      'first',
      'types/first.types.ts',
      "export type Second = import('#core/second/types/second.types').Second;",
    );
    source(
      'second',
      'types/second.types.ts',
      "export type First = typeof import('#core/first/types/first.types').First;",
    );
    assert.deepEqual(check(), []);
  });
});

test('literal dynamic imports cannot bypass private feature boundaries', () => {
  fixture(({ module, source, check }) => {
    module('first');
    module('second');
    source(
      'first',
      'services/first.service.ts',
      "export async function load() { return import('#core/second/controllers/secret.controller'); }",
    );
    assert.match(check().join('\n'), /private cross-feature import/);
  });
});

test('computed imports fail with a path and source line', () => {
  fixture(({ module, source, check }) => {
    module('first');
    source(
      'first',
      'services/first.service.ts',
      "const target = './other.js';\nexport const load = () => import(target);",
    );
    assert.match(
      check().join('\n'),
      /first.service.ts:2: computed dynamic import cannot be checked statically/,
    );
  });
});

test('fake imports inside comments and strings do not add dependencies', () => {
  fixture(({ module, source, check }) => {
    module('first');
    module('second');
    const other = '#core/second/controllers/secret.controller';
    source(
      'first',
      'services/first.service.ts',
      '// import { Secret } from "' +
        other +
        '";\n' +
        'export const note = "export * from ' +
        other +
        '";',
    );
    assert.deepEqual(check(), []);
  });
});

test('allows pilot inner dependencies through aliases and NodeNext relative imports', () => {
  fixture(({ module, source, check }) => {
    module('training-programs');
    source('training-programs', 'domain/model.ts', 'export type Model = string;');
    source('training-programs', 'domain/policy.ts', "import type { Model } from './model.js';");
    source(
      'training-programs',
      'application/ports/publication.ts',
      "export type { Model } from '#core/training-programs/domain/model';",
    );
    source(
      'training-programs',
      'application/publish.ts',
      "import type { Model } from './ports/publication.js';",
    );
    assert.deepEqual(check(), []);
  });
});

test.each([
  ['mts', 'mjs'],
  ['cts', 'cjs'],
  ['d.mts', 'mjs'],
  ['d.cts', 'cjs'],
])('resolves .%s files through relative .%s imports', (sourceExtension, outputExtension) => {
  fixture(({ module, source, check }) => {
    module('training-programs');
    source('training-programs', `domain/model.${sourceExtension}`, 'export type Model = string;');
    source(
      'training-programs',
      'application/publish.ts',
      `import type { Model } from '../domain/model.${outputExtension}';`,
    );
    assert.deepEqual(check(), []);
  });
});

test.each([
  ['mts', 'mjs'],
  ['cts', 'cjs'],
])('rejects outward .%s imports through relative .%s paths', (sourceExtension, outputExtension) => {
  fixture(({ module, source, check }) => {
    module('training-programs');
    source(
      'training-programs',
      `application/port.${sourceExtension}`,
      'export type Port = string;',
    );
    source(
      'training-programs',
      `domain/policy.${sourceExtension}`,
      `import type { Port } from '../application/port.${outputExtension}';`,
    );
    assert.deepEqual(check(), [
      `src/core/training-programs/domain/policy.${sourceExtension}: clean architecture domain import '../application/port.${outputExtension}' must resolve within its allowed inner layers`,
    ]);
  });
});

test('rejects mismatched NodeNext relative extensions', () => {
  fixture(({ module, source, check }) => {
    module('training-programs');
    source('training-programs', 'domain/model.cts', 'export type Model = string;');
    source('training-programs', 'domain/model.mjs.ts', 'export type Model = string;');
    source('training-programs', 'domain/policy.ts', "import type { Model } from './model.mjs';");
    assert.match(check().join('\n'), /clean architecture domain import '\.\/model\.mjs'/);
  });
});

test.each([
  ['domain', "import { Injectable } from '@nestjs/common';"],
  ['domain', "import type { Prisma } from '#prisma/client';"],
  ['domain', "import type { Port } from '../application/port.js';"],
  ['domain', "import type { Port } from '#core/training-programs/application/port';"],
  ['domain', "export * from '../repositories/adapter.js';"],
  ['domain', "import { Dto } from '../dto/input.js';"],
  ['domain', "import { Adapter } from '#infra/database/index';"],
  ['domain', "import { readFile } from 'node:fs';"],
  ['domain', "import { x } from '@ovranto/domain';"],
  ['domain', "import { x } from './missing.js';"],
  ['domain', "import type { X } from '#core/training-programs/domain/../dto/input';"],
  ['application', "import { Injectable } from '@nestjs/common';"],
  ['application', "type Client = import('#prisma/client').PrismaClient;"],
  ['application', "import type { X } from '../types/payload.js';"],
  ['application', "import { Adapter } from '../repositories/adapter.js';"],
  ['application', "import { Service } from '../services/service.js';"],
  ['application', "import { Controller } from '../controllers/controller.js';"],
  ['application', "import { Adapter } from '../infrastructure/adapter.js';"],
  ['application', "import { Dto } from '../presentation/dto.js';"],
  ['application', "import { x } from '#core/workouts/public-api';"],
])('rejects outward or unresolved %s imports: %s', (layer, statement) => {
  fixture(({ module, source, check }) => {
    module('training-programs');
    module('workouts');
    source('workouts', 'public-api.ts', 'export const x = 1;');
    for (const target of [
      'application/port.ts',
      'repositories/adapter.ts',
      'dto/input.ts',
      'types/payload.ts',
      'services/service.ts',
      'controllers/controller.ts',
      'infrastructure/adapter.ts',
      'presentation/dto.ts',
    ]) {
      source('training-programs', target, 'export {};');
    }
    source('training-programs', layer + '/example.ts', statement);
    assert.match(check().join('\n'), new RegExp('clean architecture ' + layer + ' import'));
  });
});

test('rejects computed imports and requires in opted-in layers', () => {
  fixture(({ module, source, check }) => {
    module('training-programs');
    source(
      'training-programs',
      'domain/policy.ts',
      'const a = import(name); const b = require(name);',
    );
    const errors = check().join('\n');
    assert.match(errors, /computed dynamic import cannot be checked statically/);
    assert.match(errors, /computed require cannot be checked statically/);
  });
});

test('rejects cycles across type-only, alias and barrel edges in migrated code', () => {
  fixture(({ module, source, check }) => {
    module('training-programs');
    source('training-programs', 'domain/model.ts', "import type { T } from './index.js';");
    source(
      'training-programs',
      'domain/index.ts',
      "export type { T } from '#core/training-programs/domain/model';",
    );
    assert.match(
      check().join('\n'),
      /clean architecture file dependency cycle: domain\/index.ts -> domain\/model.ts -> domain\/index.ts/,
    );
    source('training-programs', 'domain/model.ts', 'export type T = string;');
    assert.deepEqual(check(), []);
    source('training-programs', 'application/self.ts', "import type { T } from './self.js';");
    assert.match(
      check().join('\n'),
      /clean architecture file dependency cycle: application\/self.ts -> application\/self.ts/,
    );
  });
});

test('rejects cycles through .ts, .mts and .cts files', () => {
  fixture(({ module, source, check }) => {
    module('training-programs');
    source(
      'training-programs',
      'domain/a.ts',
      "import type { B } from './b.mjs'; export type A = B;",
    );
    source(
      'training-programs',
      'domain/b.mts',
      "import type { C } from './c.cjs'; export type B = C;",
    );
    source(
      'training-programs',
      'domain/c.cts',
      `import type { A } from './a.js' with { 'resolution-mode': 'import' }; export type C = { model: A };`,
    );
    assert.match(
      check().join('\n'),
      /clean architecture file dependency cycle: domain\/a.ts -> domain\/b.mts -> domain\/c.cts -> domain\/a.ts/,
    );
  });
});

test('keeps legacy outer folders outside the inward rules without exempting new inner folders', () => {
  fixture(({ module, source, check }) => {
    module('training-programs');
    module('workouts');
    source(
      'training-programs',
      'services/legacy.service.ts',
      "import { Injectable } from '@nestjs/common';",
    );
    source(
      'training-programs',
      'policies/legacy.policy.ts',
      "import type { Prisma } from '#prisma/client';",
    );
    module('other');
    source('other', 'services/legacy.ts', "import { Injectable } from '@nestjs/common';");
    source(
      'workouts',
      'services/legacy.service.ts',
      "import { Injectable } from '@nestjs/common';",
    );
    source('training-programs', 'domain/policy.ts', 'export const rule = true;');
    source(
      'training-programs',
      'repositories/adapter.ts',
      "import { rule } from '../domain/policy.js';",
    );
    assert.deepEqual(check(), []);
  });
});

test('allows inward Workouts imports without migrating legacy services', () => {
  fixture(({ module, source, check }) => {
    module('workouts');
    source('workouts', 'domain/model.ts', 'export type Model = string;');
    source(
      'workouts',
      'application/complete.ts',
      "import type { Model } from '#core/workouts/domain/model';",
    );
    source(
      'workouts',
      'services/workouts.service.ts',
      "import { Injectable } from '@nestjs/common';",
    );
    assert.deepEqual(check(), []);
  });
});

test.each([
  ['domain', "import type { Prisma } from '#prisma/client';"],
  ['domain', "import { x } from '@ovranto/domain';"],
  ['domain', "import type { X } from '../application/port.js';"],
  ['application', "import { Injectable } from '@nestjs/common';"],
  ['application', "export * from '../repositories/adapter.js';"],
])('rejects outward Workouts %s imports: %s', (layer, statement) => {
  fixture(({ module, source, check }) => {
    module('workouts');
    source('workouts', 'application/port.ts', 'export type X = string;');
    source('workouts', 'repositories/adapter.ts', 'export {};');
    source('workouts', layer + '/example.ts', statement);
    assert.match(check().join('\n'), new RegExp('clean architecture ' + layer + ' import'));
  });
});

test('rejects type-only cycles inside Workouts application', () => {
  fixture(({ module, source, check }) => {
    module('workouts');
    source('workouts', 'application/a.ts', "import type { B } from './b.js';");
    source('workouts', 'application/b.ts', "import type { A } from './a.js';");
    assert.match(check().join('\n'), /workouts: clean architecture file dependency cycle/);
  });
});

test('allows inward Trainer–Athletes dependencies without migrating legacy services', () => {
  fixture(({ module, source, check }) => {
    module('trainer-athlete-relationships');
    source('trainer-athlete-relationships', 'domain/lifecycle.ts', 'export type Status = string;');
    source(
      'trainer-athlete-relationships',
      'application/terminate.ts',
      "import type { Status } from '#core/trainer-athlete-relationships/domain/lifecycle';",
    );
    source(
      'trainer-athlete-relationships',
      'services/termination.service.ts',
      "import { Injectable } from '@nestjs/common';",
    );
    assert.deepEqual(check(), []);
  });
});

test.each([
  ['domain', "import type { Prisma } from '#prisma/client';"],
  ['domain', "import type { X } from '../application/port.js';"],
  ['application', "import { Injectable } from '@nestjs/common';"],
  ['application', "export * from '../repositories/adapter.js';"],
  ['application', "import type { X } from '#core/accounts/public-api';"],
])('rejects outward Trainer–Athletes %s imports: %s', (layer, statement) => {
  fixture(({ module, source, check }) => {
    module('trainer-athlete-relationships');
    module('accounts');
    source('accounts', 'public-api.ts', 'export type X = string;');
    source('trainer-athlete-relationships', 'application/port.ts', 'export type X = string;');
    source('trainer-athlete-relationships', 'repositories/adapter.ts', 'export {};');
    source('trainer-athlete-relationships', layer + '/example.ts', statement);
    assert.match(check().join('\n'), new RegExp('clean architecture ' + layer + ' import'));
  });
});

test('rejects type-only cycles inside Trainer–Athletes application', () => {
  fixture(({ module, source, check }) => {
    module('trainer-athlete-relationships');
    source('trainer-athlete-relationships', 'application/a.ts', "import type { B } from './b.js';");
    source('trainer-athlete-relationships', 'application/b.ts', "import type { A } from './a.js';");
    assert.match(
      check().join('\n'),
      /trainer-athlete-relationships: clean architecture file dependency cycle/,
    );
  });
});

test('ADR-010 allows root composition and independent audience adapters using explicit feature contracts', () => {
  fixture(({ module, write, check }) => {
    module('accounts');
    write('src/core/accounts/public-api.ts', 'export class UsersRead {}');
    write(
      'src/interfaces/admin/admin-api.module.ts',
      "import { AccountsModule } from '#core/accounts/accounts.module';\n" +
        '@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
    );
    write(
      'src/interfaces/admin/accounts/users.controller.ts',
      "import { UsersRead } from '#core/accounts/public-api'; import { Limit } from '#common/limit';",
    );
    write(
      'src/interfaces/shared/accounts/users.controller.ts',
      "import type { UsersRead } from '../../../core/accounts/public-api.js';",
    );
    write(
      'src/interfaces/api.module.ts',
      "import './admin/admin-api.module.js'; import './shared/accounts/users.controller.js';",
    );
    assert.deepEqual(check(), []);
  });
});

test('ADR-010 rejects reverse dependencies from modules, common and infrastructure, including type-only imports', () => {
  fixture(({ module, source, write, check }) => {
    module('accounts');
    write('src/interfaces/admin/admin-api.module.ts', 'export class AdminApiModule {}');
    source(
      'accounts',
      'services/users.service.ts',
      "import type { AdminApiModule } from '#interfaces/admin/admin-api.module';",
    );
    write(
      'src/common/auth/policy.ts',
      "export type Policy = import('../../interfaces/admin/admin-api.module.js').AdminApiModule;",
    );
    write(
      'src/infra/health/health.service.ts',
      "import '../../interfaces/admin/admin-api.module.js';",
    );
    assert.equal(
      check().filter((error) => error.includes('inward layer cannot import API interface')).length,
      3,
    );
  });
});

test('ADR-010 rejects cross-audience imports and root composition imports from an audience', () => {
  fixture(({ module, write, check }) => {
    module('accounts');
    write(
      'src/interfaces/admin/admin-api.module.ts',
      "import '../shared/shared-api.module.js'; import type { ApiModule } from '#interfaces/api.module';",
    );
    write('src/interfaces/shared/shared-api.module.ts', 'export class SharedApiModule {}');
    write('src/interfaces/api.module.ts', 'export class ApiModule {}');
    assert.equal(check().filter((error) => error.includes('audience cannot import')).length, 2);
  });
});

test('ADR-010 rejects private feature files through aliases, relative imports, re-exports and type queries', () => {
  fixture(({ module, write, check }) => {
    module('accounts');
    write(
      'src/interfaces/admin/accounts/users.controller.ts',
      [
        "import { Repository } from '#core/accounts/repositories/users.repository';",
        "import type { Row } from '../../../core/accounts/selects/users.select.js';",
        "export { Service } from '#core/accounts/services/users.service';",
        "type Policy = import('#core/accounts/policies/users.policy').Policy;",
        "import '#core/unknown/public-api';",
      ].join('\n'),
    );
    assert.equal(
      check().filter((error) => error.includes('explicit feature module or public-api')).length,
      5,
    );
  });
});

test('ADR-010 blocks persistence and computed imports from audience adapters', () => {
  fixture(({ module, write, check }) => {
    module('accounts');
    write(
      'src/interfaces/admin/accounts/users.controller.ts',
      [
        "import type { Role } from '#prisma/client';",
        "import { PrismaClient } from '@prisma/client';",
        "import { PrismaService } from '../../../infra/database/prisma.service.js';",
        "import('#infra/database/index');",
        'import(path); require(path);',
      ].join('\n'),
    );
    const errors = check();
    assert.equal(
      errors.filter((error) => error.includes('cannot import persistence directly')).length,
      4,
    );
    assert.equal(errors.filter((error) => error.includes('computed import/require')).length, 1);
  });
});

test('ADR-010 does not allow an unclassified API source directory', () => {
  fixture(({ module, write, check }) => {
    module('accounts');
    write('src/interfaces/misc/users.controller.ts', 'export class UsersController {}');
    assert.match(check().join('\n'), /API interface must belong to an audience/);
  });
});

test('SA02a Workouts-to-Accounts accepts the narrow token and type, rejects deep imports and broad runtime service', () => {
  fixture(({ module, source, check }) => {
    module(
      'accounts',
      '@Module({ exports: [ACCOUNT_CAPABILITIES_READER, UsersService] }) export class AccountsModule {}',
    );
    module(
      'workouts',
      "import { AccountsModule } from '#core/accounts/accounts.module';\n" +
        '@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
    );
    const file = 'services/workouts.service.ts';
    source(
      'workouts',
      file,
      "import { ACCOUNT_CAPABILITIES_READER, type AccountCapabilitiesReader } from '#core/accounts/public-api';",
    );
    assert.deepEqual(check(), []);
    source(
      'workouts',
      file,
      "import type { AccountCapabilitiesReader } from '#core/accounts/public-api';",
    );
    assert.deepEqual(check(), []);
    source(
      'workouts',
      file,
      "import type { AccountCapabilitiesReader } from '#core/accounts/types/account-capabilities.contract';",
    );
    assert.match(check().join(' '), /Workouts-to-Accounts must use public-api/);
    source(
      'workouts',
      file,
      "import { UsersService } from '#core/accounts/services/users.service';",
    );
    assert.match(check().join(' '), /Workouts-to-Accounts must use public-api/);
    source(
      'workouts',
      file,
      "import { UsersService as BroadService } from '#core/accounts/public-api';",
    );
    assert.match(check().join(' '), /must inject ACCOUNT_CAPABILITIES_READER/);
    for (const forbidden of [
      "import * as accounts from '#core/accounts/public-api';",
      "import broad, { ACCOUNT_CAPABILITIES_READER } from '#core/accounts/public-api';",
      "import { AdminUsersReadService } from '#core/accounts/public-api';",
      "import { deriveAccountCapabilities } from '#core/accounts/public-api';",
      "const accounts = import('#core/accounts/public-api');",
      "export * from '#core/accounts/public-api';",
    ]) {
      source('workouts', file, forbidden);
      assert.match(check().join(' '), /Workouts-to-Accounts must import only/);
    }
  });
});

test('SA02a injected capability token requires owning module import and export', () => {
  fixture(({ module, source, check }) => {
    module('accounts');
    module('workouts');
    source(
      'workouts',
      'services/workouts.service.ts',
      "import { ACCOUNT_CAPABILITIES_READER } from '#core/accounts/public-api';",
    );
    assert.match(check().join(' '), /requires AccountsModule/);
    assert.match(check().join(' '), /must be exported by accounts.module.ts/);
    module(
      'accounts',
      '@Module({ exports: [ACCOUNT_CAPABILITIES_READER] }) export class AccountsModule {}',
    );
    module(
      'workouts',
      "import { AccountsModule } from '#core/accounts/accounts.module';\n" +
        '@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
    );
    assert.deepEqual(check(), []);
  });
});

test('SA02b Authentication-to-Accounts accepts canonical facade and type contracts but rejects deep paths and broad service', () => {
  fixture(({ module, source, check }) => {
    module(
      'accounts',
      '@Module({ exports: [UsersAuthFacade, UsersService] }) export class AccountsModule {}',
    );
    module(
      'authentication',
      "import { AccountsModule } from '#core/accounts/accounts.module';\n" +
        '@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
    );
    const file = 'services/credentials.service.ts';
    source(
      'authentication',
      file,
      "import { UsersAuthFacade } from '#core/accounts/public-api'; import type { UserResponse, UserWithCredentialsPayload } from '#core/accounts/public-api';",
    );
    assert.deepEqual(check(), []);
    source(
      'authentication',
      file,
      "import { UsersAuthFacade } from '#core/accounts/services/users-auth.facade';",
    );
    assert.match(check().join(' '), /Authentication-to-Accounts must use public-api/);
    source(
      'authentication',
      file,
      "import type { UserResponse } from '#core/accounts/types/user-payload.types';",
    );
    assert.match(check().join(' '), /Authentication-to-Accounts must use public-api/);
    source(
      'authentication',
      file,
      "import { UsersService as BroadService } from '#core/accounts/public-api';",
    );
    assert.match(check().join(' '), /must use UsersAuthFacade/);
    for (const forbidden of [
      "import * as accounts from '#core/accounts/public-api';",
      "import broad, { UsersAuthFacade } from '#core/accounts/public-api';",
      "import { AdminUsersReadService } from '#core/accounts/public-api';",
      "import { UsersAuthFacade, deriveAccountCapabilities } from '#core/accounts/public-api';",
      "const accounts = import('#core/accounts/public-api');",
      "const accounts = require('#core/accounts/public-api');",
      "export * from '#core/accounts/public-api';",
    ]) {
      source('authentication', file, forbidden);
      assert.match(check().join(' '), /must use UsersAuthFacade as a named value/);
    }
    source(
      'authentication',
      file,
      "const target = '#core/accounts/public-api';\nconst accounts = require(target);",
    );
    assert.match(check().join(' '), /computed require cannot be checked statically/);
    source(
      'authentication',
      file,
      "import { UsersAuthFacade as Facade, type UserResponse } from '#core/accounts/public-api';",
    );
    assert.deepEqual(check(), []);
  });
});

test('SA02b preserves module and export checks for the injected facade without requiring DI for types', () => {
  fixture(({ module, source, check }) => {
    module('accounts');
    module('authentication');
    const file = 'services/credentials.service.ts';
    source(
      'authentication',
      file,
      "import type { UserResponse, UsersAuthFacade } from '#core/accounts/public-api';",
    );
    assert.deepEqual(check(), []);
    source(
      'authentication',
      file,
      "import { UsersAuthFacade as Facade } from '#core/accounts/public-api';",
    );
    assert.match(check().join(' '), /UsersAuthFacade requires AccountsModule/);
    assert.match(check().join(' '), /UsersAuthFacade must be exported/);
    module('accounts', '@Module({ exports: [UsersAuthFacade] }) export class AccountsModule {}');
    module(
      'authentication',
      "import { AccountsModule } from '#core/accounts/accounts.module';\n" +
        '@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
    );
    assert.deepEqual(check(), []);
  });
});

test.each(['notifications', 'trainer-onboarding', 'new-feature'])(
  'SA03a automatically protects inner directories of %s',
  (name) => {
    fixture(({ module, source, check }) => {
      module(name);
      source(name, 'domain/model.ts', 'export type Model = string;');
      source(name, 'application/run.ts', "import type { Model } from '../domain/model.js';");
      source(name, 'services/legacy.service.ts', "import { Injectable } from '@nestjs/common';");
      assert.deepEqual(check(), []);
      for (const statement of [
        "import type { Prisma } from '#prisma/client';",
        "import { Injectable } from '@nestjs/common';",
        "import type { X } from '../application/run.js';",
        "import { x } from '@ovranto/domain';",
        "import { z } from 'zod';",
        "import { x } from '#common/rbac/admin-permissions';",
        'const x = require(name);',
      ]) {
        source(name, 'domain/new.ts', statement);
        assert.match(check().join(' '), /clean architecture domain import|computed require/);
      }
      source(name, 'domain/new.ts', "import type { Model } from './model.js';");
      assert.deepEqual(check(), []);
      source(name, 'domain/model.ts', "import type { Model } from './new.js';");
      assert.match(check().join(' '), /clean architecture file dependency cycle/);
    });
  },
);

test('SA03a legacy allowance is exact, single-use and cannot be moved, widened or converted to value imports', () => {
  fixture(({ module, source, check }) => {
    module('trainer-onboarding');
    const file = 'domain/trainer-application.lifecycle.ts';
    const allowed = "import type { TrainerApplicationStatus } from '#prisma/client';";
    source('trainer-onboarding', file, allowed);
    assert.deepEqual(check(), []);
    for (const statement of [
      allowed + '\n' + allowed,
      "import type { TrainerApplicationStatus, Prisma } from '#prisma/client';",
      "import { TrainerApplicationStatus } from '#prisma/client';",
      "type Status = import('#prisma/client').TrainerApplicationStatus;",
    ]) {
      source('trainer-onboarding', file, statement);
      assert.match(check().join(' '), /clean architecture domain import/);
    }
    source('trainer-onboarding', file, allowed);
    source('trainer-onboarding', 'domain/new.ts', allowed);
    assert.match(check().join(' '), /clean architecture domain import/);
  });
});

test('NM06.5 migrates only the two exact admin notification RBAC allowances', () => {
  fixture(({ module, source, check }) => {
    module('notifications');
    const file = 'domain/admin-notification.policy.ts';
    const permissions = "import { hasAdminPermission } from '#common/rbac/admin-permissions';";
    const allowlist =
      "import { parseOperatorSuperAdminIds } from '#common/rbac/operator-superadmin-allowlist';";
    source('notifications', file, permissions + '\n' + allowlist);
    assert.deepEqual(check(), []);
    for (const statement of [
      permissions + '\n' + permissions,
      allowlist + '\n' + allowlist,
      permissions.replace('#common/', '#src/common/'),
      allowlist.replace('#common/', '#src/common/'),
      permissions.replace('hasAdminPermission }', 'hasAdminPermission, other }'),
      allowlist.replace('parseOperatorSuperAdminIds }', 'parseOperatorSuperAdminIds, other }'),
      "export { hasAdminPermission } from '#common/rbac/admin-permissions';",
      "const permissions = import('#common/rbac/admin-permissions');",
    ]) {
      source('notifications', file, statement);
      assert.match(check().join(' '), /clean architecture domain import/);
    }
    source('notifications', file, permissions + '\n' + allowlist);
    source('notifications', 'domain/new.ts', permissions);
    assert.match(check().join(' '), /clean architecture domain import/);
    source('notifications', 'domain/new.ts', allowlist);
    assert.match(check().join(' '), /clean architecture domain import/);
  });
});

test('SA03a preserves existing shared imports but rejects broader imports in the same file', () => {
  fixture(({ module, source, check }) => {
    module('notifications');
    const file = 'domain/notification-inbox.policy.ts';
    source('notifications', file, "import { z } from 'zod';");
    assert.deepEqual(check(), []);
    source('notifications', file, "import { z, ZodError } from 'zod';");
    assert.match(check().join(' '), /clean architecture domain import/);
  });
});

test('NM08.4 preserves the exact trainer notification domain type-only allowance', () => {
  fixture(({ module, source, check }) => {
    module('notifications');
    const file = 'domain/trainer-notification.policy.ts';
    const allowed =
      "import type { Prisma, TrainerAthleteRelationshipStatus } from '#prisma/client';";
    source('notifications', file, allowed);
    assert.deepEqual(check(), []);
    for (const statement of [
      allowed + '\n' + allowed,
      "import type { Prisma, TrainerAthleteStatus } from '#prisma/client';",
      "import type { Prisma, TrainerAthleteRelationshipStatus, Role } from '#prisma/client';",
      "import { Prisma, TrainerAthleteRelationshipStatus } from '#prisma/client';",
    ]) {
      source('notifications', file, statement);
      assert.match(check().join(' '), /clean architecture domain import/);
    }
    source('notifications', file, allowed);
    source('notifications', 'domain/new.ts', allowed);
    assert.match(check().join(' '), /clean architecture domain import/);
  });
});

test('AAR15.2 Analytics accepts the capability token and rejects broad Accounts runtime imports', () => {
  fixture(({ module, source, check }) => {
    module(
      'accounts',
      '@Module({ exports: [ACCOUNT_CAPABILITIES_READER, UsersService] }) export class AccountsModule {}',
    );
    module(
      'workout-analytics',
      "import { AccountsModule } from '#core/accounts/accounts.module';\n" +
        '@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
    );
    const file = 'services/workout-analytics.service.ts';
    for (const allowed of [
      "import { ACCOUNT_CAPABILITIES_READER, type AccountCapabilitiesReader } from '#core/accounts/public-api';",
      "import type { AccountCapabilitiesReader } from '#core/accounts/public-api';",
    ]) {
      source('workout-analytics', file, allowed);
      assert.deepEqual(check(), []);
    }
    for (const forbidden of [
      "import { UsersService as Broad } from '#core/accounts/public-api';",
      "import * as accounts from '#core/accounts/public-api';",
      "import broad, { ACCOUNT_CAPABILITIES_READER } from '#core/accounts/public-api';",
      "const accounts = import('#core/accounts/public-api');",
      "export * from '#core/accounts/public-api';",
    ]) {
      source('workout-analytics', file, forbidden);
      assert.match(check().join(' '), /WorkoutAnalytics-to-Accounts must import only/);
    }
    for (const forbidden of [
      "import { UsersService } from '#core/accounts/services/users.service';",
      "import type { AccountCapabilitiesReader } from '#core/accounts/types/account-capabilities.contract';",
    ]) {
      source('workout-analytics', file, forbidden);
      assert.match(check().join(' '), /WorkoutAnalytics-to-Accounts must use public-api/);
    }
  });
});

test('AAR15.2 Analytics token requires AccountsModule import and export', () => {
  fixture(({ module, source, check }) => {
    module('accounts');
    module('workout-analytics');
    source(
      'workout-analytics',
      'services/workout-analytics.service.ts',
      "import { ACCOUNT_CAPABILITIES_READER } from '#core/accounts/public-api';",
    );
    assert.match(check().join(' '), /requires AccountsModule in workout-analytics.module.ts/);
    assert.match(check().join(' '), /must be exported by accounts.module.ts/);
    module(
      'accounts',
      '@Module({ exports: [ACCOUNT_CAPABILITIES_READER] }) export class AccountsModule {}',
    );
    module(
      'workout-analytics',
      "import { AccountsModule } from '#core/accounts/accounts.module';\n" +
        '@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
    );
    assert.deepEqual(check(), []);
  });
});

test('AAR15.2b Exercises accepts the capability token and rejects broad Accounts runtime imports', () => {
  fixture(({ module, source, check }) => {
    module(
      'accounts',
      '@Module({ exports: [ACCOUNT_CAPABILITIES_READER, UsersService] }) export class AccountsModule {}',
    );
    module(
      'exercises',
      "import { AccountsModule } from '#core/accounts/accounts.module';\n" +
        '@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
    );
    const file = 'services/exercises.service.ts';
    for (const allowed of [
      "import { ACCOUNT_CAPABILITIES_READER, type AccountCapabilityChecks } from '#core/accounts/public-api';",
      "import type { AccountCapabilityChecks } from '#core/accounts/public-api';",
    ]) {
      source('exercises', file, allowed);
      assert.deepEqual(check(), []);
    }
    for (const forbidden of [
      "import { UsersService as Broad } from '#core/accounts/public-api';",
      "import * as accounts from '#core/accounts/public-api';",
      "import broad, { ACCOUNT_CAPABILITIES_READER } from '#core/accounts/public-api';",
      "const accounts = import('#core/accounts/public-api');",
      "export * from '#core/accounts/public-api';",
    ]) {
      source('exercises', file, forbidden);
      assert.match(check().join(' '), /Exercises-to-Accounts must import only/);
    }
    for (const forbidden of [
      "import { UsersService } from '#core/accounts/services/users.service';",
      "import type { AccountCapabilityChecks } from '#core/accounts/types/account-capabilities.contract';",
    ]) {
      source('exercises', file, forbidden);
      assert.match(check().join(' '), /Exercises-to-Accounts must use public-api/);
    }
  });
});

test('AAR15.2b Exercises token requires AccountsModule import and export', () => {
  fixture(({ module, source, check }) => {
    module('accounts');
    module('exercises');
    source(
      'exercises',
      'services/exercises.service.ts',
      "import { ACCOUNT_CAPABILITIES_READER } from '#core/accounts/public-api';",
    );
    assert.match(check().join(' '), /requires AccountsModule in exercises.module.ts/);
    assert.match(check().join(' '), /must be exported by accounts.module.ts/);
    module(
      'accounts',
      '@Module({ exports: [ACCOUNT_CAPABILITIES_READER] }) export class AccountsModule {}',
    );
    module(
      'exercises',
      "import { AccountsModule } from '#core/accounts/accounts.module';\n" +
        '@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
    );
    assert.deepEqual(check(), []);
  });
});

test.each([
  [
    'trainer-athlete-relationships',
    'services/trainer-athletes.service.ts',
    'repositories/trainer-athletes.repository.ts',
  ],
  [
    'training-programs',
    'services/training-program-access.service.ts',
    'repositories/training-program-assignment.repository.ts',
  ],
])(
  '%s allows the pure Accounts policy only in its locking repository',
  (feature, service, repository) => {
    fixture(({ module, source, check }) => {
      const policy = "import { deriveAccountCapabilities } from '#core/accounts/public-api';";
      module(
        'accounts',
        '@Module({ exports: [ACCOUNT_CAPABILITIES_READER] }) export class AccountsModule {}',
      );
      module(
        feature,
        "import { AccountsModule } from '#core/accounts/accounts.module';\n" +
          '@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
      );
      source(feature, repository, policy);
      source(
        feature,
        service,
        "import { ACCOUNT_CAPABILITIES_READER, type AccountCapabilitiesReader } from '#core/accounts/public-api';",
      );
      assert.deepEqual(check(), []);
      source(feature, service, policy);
      assert.match(check().join(' '), /-to-Accounts must import only/);
      source(feature, service, "import { UsersService } from '#core/accounts/public-api';");
      assert.match(check().join(' '), /must inject ACCOUNT_CAPABILITIES_READER/);
      source(
        feature,
        service,
        "import { UsersService } from '#core/accounts/services/users.service';",
      );
      assert.match(check().join(' '), /-to-Accounts must use public-api/);
    });
  },
);

test('AAR15.3b Workouts uses the narrow Exercise reader and keeps the locked-write primitives scoped', () => {
  fixture(({ module, source, check }) => {
    const file = 'services/workouts.service.ts';
    const token =
      "import { WORKOUT_EXERCISE_READER, type WorkoutExerciseReader } from '#core/exercises/public-api';";
    module('exercises');
    module('workouts');
    source('workouts', file, token);
    assert.match(check().join(' '), /requires ExercisesModule/);
    assert.match(check().join(' '), /must be exported by exercises.module.ts/);
    module(
      'exercises',
      '@Module({ exports: [WORKOUT_EXERCISE_READER, ExercisesService] }) export class ExercisesModule {}',
    );
    module('workouts', "import { ExercisesModule } from '#core/exercises/exercises.module';");
    assert.match(check().join(' '), /requires ExercisesModule in @Module imports/);
    module(
      'workouts',
      "import { ExercisesModule as CatalogModule } from '#core/exercises/exercises.module';\n" +
        '@Module({ imports: [CatalogModule] }) export class ConsumerModule {}',
    );
    assert.deepEqual(check(), []);
    module(
      'workouts',
      "import { ExercisesModule } from '#core/exercises/exercises.module';\n" +
        '@Module({ imports: [OtherModule] }) export class ConsumerModule {}',
    );
    assert.match(check().join(' '), /requires ExercisesModule in @Module imports/);
    module(
      'workouts',
      "import type { ExercisesModule } from '#core/exercises/exercises.module';\n" +
        '@Module({ imports: [ExercisesModule] }) export class ConsumerModule {}',
    );
    assert.match(check().join(' '), /requires ExercisesModule in @Module imports/);
    module(
      'workouts',
      "import { ExercisesModule } from '#core/exercises/exercises.module';\n" +
        '@Module({ imports: [ExercisesModule] }) export class ConsumerModule {}',
    );
    assert.deepEqual(check(), []);
    for (const forbidden of [
      "import { ExercisesService } from '#core/exercises/public-api';",
      "import * as exercises from '#core/exercises/public-api';",
      "import broad, { WORKOUT_EXERCISE_READER } from '#core/exercises/public-api';",
      "const exercises = import('#core/exercises/public-api');",
      "export * from '#core/exercises/public-api';",
      "import { buildExerciseVisibilityWhere } from '#core/exercises/public-api';",
    ]) {
      source('workouts', file, forbidden);
      assert.match(check().join(' '), /Workouts-to-Exercises must use the narrow named contract/);
    }
    source(
      'workouts',
      file,
      "import { ExercisesService } from '#core/exercises/services/exercises.service';",
    );
    assert.match(check().join(' '), /Workouts-to-Exercises must use public-api/);
    source('workouts', file, token);
    source(
      'workouts',
      'repositories/workout-creation.repository.ts',
      "import { buildExerciseVisibilityWhere, workoutExerciseReferenceSelect } from '#core/exercises/public-api';",
    );
    assert.deepEqual(check(), []);
    source(
      'workouts',
      'repositories/workout-creation.repository.ts',
      "import { ExercisesService } from '#core/exercises/public-api';",
    );
    assert.match(check().join(' '), /Workouts-to-Exercises must use the narrow named contract/);
  });
});

test('AAR15.3c Workouts uses only the relationship access reader with its owning module', () => {
  fixture(({ module, source, check }) => {
    const feature = 'trainer-athlete-relationships';
    const file = 'services/workouts.service.ts';
    const api = '#core/trainer-athlete-relationships/public-api';
    const token =
      "import { EXERCISE_ACCESS_READER, type ExerciseAccessReader } from '" + api + "';";
    module(feature);
    module('workouts');
    source('workouts', file, token);
    assert.match(check().join(' '), /requires TrainerAthleteRelationshipsModule/);
    assert.match(check().join(' '), /must be exported by the owning module/);
    module(
      feature,
      '@Module({ exports: [EXERCISE_ACCESS_READER, TrainerAthletesService] }) export class TrainerAthleteRelationshipsModule {}',
    );
    module(
      'workouts',
      "import { TrainerAthleteRelationshipsModule } from '#core/trainer-athlete-relationships/trainer-athlete-relationships.module';",
    );
    assert.match(check().join(' '), /requires TrainerAthleteRelationshipsModule/);
    module(
      'workouts',
      "import { TrainerAthleteRelationshipsModule as RelationshipsModule } from '#core/trainer-athlete-relationships/trainer-athlete-relationships.module';\n" +
        '@Module({ imports: [RelationshipsModule] }) export class ConsumerModule {}',
    );
    assert.deepEqual(check(), []);
    module(
      'workouts',
      "import { TrainerAthleteRelationshipsModule } from '#core/trainer-athlete-relationships/trainer-athlete-relationships.module';\n" +
        '@Module({ imports: [OtherModule] }) export class ConsumerModule {}',
    );
    assert.match(check().join(' '), /requires TrainerAthleteRelationshipsModule/);
    module(
      'workouts',
      "import type { TrainerAthleteRelationshipsModule } from '#core/trainer-athlete-relationships/trainer-athlete-relationships.module';\n" +
        '@Module({ imports: [TrainerAthleteRelationshipsModule] }) export class ConsumerModule {}',
    );
    assert.match(check().join(' '), /requires TrainerAthleteRelationshipsModule/);
    module(
      'workouts',
      "import { TrainerAthleteRelationshipsModule } from '#core/trainer-athlete-relationships/trainer-athlete-relationships.module';\n" +
        '@Module({ imports: [TrainerAthleteRelationshipsModule] }) export class ConsumerModule {}',
    );
    assert.deepEqual(check(), []);
    for (const clause of [
      '{ TrainerAthletesService }',
      '{ TrainerDashboardService }',
      '* as relationships',
      'broad, { EXERCISE_ACCESS_READER }',
    ]) {
      source('workouts', file, 'import ' + clause + " from '" + api + "';");
      assert.match(check().join(' '), /Workouts-to-Relationships must use EXERCISE_ACCESS_READER/);
    }
    for (const statement of [
      "const reader = import('" + api + "');",
      "export * from '" + api + "';",
    ]) {
      source('workouts', file, statement);
      assert.match(check().join(' '), /Workouts-to-Relationships must use EXERCISE_ACCESS_READER/);
    }
    source(
      'workouts',
      file,
      "import { TrainerAthletesService } from '#core/trainer-athlete-relationships/services/trainer-athletes.service';",
    );
    assert.match(check().join(' '), /Workouts-to-Relationships must use public-api/);
    source('workouts', file, "import type { ExerciseAccessReader } from '" + api + "';");
    assert.deepEqual(check(), []);
    source('workouts', file, token);
    assert.deepEqual(check(), []);
  });
});

test.each([
  'workouts',
  'workout-analytics',
  'exercises',
  'training-programs',
  'trainer-athlete-relationships',
])('AAR15.4a rejects computed require in migrated %s outer layers', (feature) => {
  fixture(({ module, source, check }) => {
    module(feature);
    module('accounts');
    const file = 'services/reader.service.ts';
    source(
      feature,
      file,
      "const target = '#core/accounts/public-api';\nexport const reader = require(target);",
    );
    assert.match(
      check().join('\n'),
      /reader.service.ts:2: computed require cannot be checked statically/,
    );
    source(feature, file, "export const reader = require('#core/accounts/public-api');");
    assert.match(check().join(' '), /-to-Accounts must import only/);
    source(feature, file, "export const load = () => require('node:path');");
    assert.deepEqual(check(), []);
    source(feature, file, '// require(target)\nexport const example = "require(target)";');
    assert.deepEqual(check(), []);
  });
});

test('AAR15.4c Training Programs uses only the named program exercise reader', () => {
  fixture(({ module, source, check }) => {
    const feature = 'training-programs';
    const file = 'services/training-program-exercise.service.ts';
    const token =
      "import { TRAINING_PROGRAM_EXERCISE_READER, type TrainingProgramExerciseReader } from '#core/exercises/public-api';";
    module('exercises');
    module(feature);
    source(feature, file, token);
    assert.match(check().join(' '), /requires ExercisesModule/);
    assert.match(check().join(' '), /must be exported by exercises.module.ts/);
    module(
      'exercises',
      '@Module({ exports: [TRAINING_PROGRAM_EXERCISE_READER, ExercisesService] }) export class ExercisesModule {}',
    );
    module(feature, "import { ExercisesModule } from '#core/exercises/exercises.module';");
    assert.match(check().join(' '), /requires ExercisesModule in @Module imports/);
    module(
      feature,
      "import { ExercisesModule as CatalogModule } from '#core/exercises/exercises.module';\n" +
        '@Module({ imports: [CatalogModule] }) export class ConsumerModule {}',
    );
    assert.deepEqual(check(), []);
    module(
      feature,
      "import { ExercisesModule } from '#core/exercises/exercises.module';\n" +
        '@Module({ imports: [OtherModule] }) export class ConsumerModule {}',
    );
    assert.match(check().join(' '), /requires ExercisesModule in @Module imports/);
    module(
      feature,
      "import type { ExercisesModule } from '#core/exercises/exercises.module';\n" +
        '@Module({ imports: [ExercisesModule] }) export class ConsumerModule {}',
    );
    assert.match(check().join(' '), /requires ExercisesModule in @Module imports/);
    module(
      feature,
      "import { ExercisesModule } from '#core/exercises/exercises.module';\n" +
        '@Module({ imports: [ExercisesModule] }) export class ConsumerModule {}',
    );
    assert.deepEqual(check(), []);
    for (const forbidden of [
      "import { ExercisesService } from '#core/exercises/public-api';",
      "import { WORKOUT_EXERCISE_READER } from '#core/exercises/public-api';",
      "import * as exercises from '#core/exercises/public-api';",
      "import broad, { TRAINING_PROGRAM_EXERCISE_READER } from '#core/exercises/public-api';",
      "const exercises = import('#core/exercises/public-api');",
      "export * from '#core/exercises/public-api';",
    ]) {
      source(feature, file, forbidden);
      assert.match(
        check().join(' '),
        /TrainingPrograms-to-Exercises must use the narrow named reader/,
      );
    }
    source(
      feature,
      file,
      "import { ExercisesService } from '#core/exercises/services/exercises.service';",
    );
    assert.match(check().join(' '), /TrainingPrograms-to-Exercises must use public-api/);
    source(feature, file, token);
    assert.deepEqual(check(), []);
  });
});

test('AAR15.4d Training Programs uses only the named relationship reader', () => {
  fixture(({ module, source, check }) => {
    const feature = 'training-programs';
    const owner = 'trainer-athlete-relationships';
    const file = 'services/training-program-assignment.service.ts';
    const api = '#core/trainer-athlete-relationships/public-api';
    const token =
      "import { PROGRAM_RELATIONSHIP_READER, type ProgramRelationshipReader } from '" + api + "';";
    module(owner);
    module(feature);
    source(feature, file, token);
    assert.match(check().join(' '), /requires TrainerAthleteRelationshipsModule/);
    assert.match(check().join(' '), /must be exported by the owning module/);
    module(
      owner,
      '@Module({ exports: [PROGRAM_RELATIONSHIP_READER, TrainerAthletesService] }) export class TrainerAthleteRelationshipsModule {}',
    );
    module(
      feature,
      "import { TrainerAthleteRelationshipsModule } from '#core/trainer-athlete-relationships/trainer-athlete-relationships.module';",
    );
    assert.match(check().join(' '), /requires TrainerAthleteRelationshipsModule/);
    module(
      feature,
      "import { TrainerAthleteRelationshipsModule as RelationshipsModule } from '#core/trainer-athlete-relationships/trainer-athlete-relationships.module';\n" +
        '@Module({ imports: [RelationshipsModule] }) export class ConsumerModule {}',
    );
    assert.deepEqual(check(), []);
    module(
      feature,
      "import { TrainerAthleteRelationshipsModule } from '#core/trainer-athlete-relationships/trainer-athlete-relationships.module';\n" +
        '@Module({ imports: [OtherModule] }) export class ConsumerModule {}',
    );
    assert.match(check().join(' '), /requires TrainerAthleteRelationshipsModule/);
    module(
      feature,
      "import type { TrainerAthleteRelationshipsModule } from '#core/trainer-athlete-relationships/trainer-athlete-relationships.module';\n" +
        '@Module({ imports: [TrainerAthleteRelationshipsModule] }) export class ConsumerModule {}',
    );
    assert.match(check().join(' '), /requires TrainerAthleteRelationshipsModule/);
    module(
      feature,
      "import { TrainerAthleteRelationshipsModule } from '#core/trainer-athlete-relationships/trainer-athlete-relationships.module';\n" +
        '@Module({ imports: [TrainerAthleteRelationshipsModule] }) export class ConsumerModule {}',
    );
    assert.deepEqual(check(), []);
    for (const clause of [
      '{ TrainerAthletesService }',
      '{ TrainerDashboardService }',
      '{ EXERCISE_ACCESS_READER }',
      '* as relationships',
      'broad, { PROGRAM_RELATIONSHIP_READER }',
    ]) {
      source(feature, file, 'import ' + clause + " from '" + api + "';");
      assert.match(
        check().join(' '),
        /TrainingPrograms-to-Relationships must use PROGRAM_RELATIONSHIP_READER/,
      );
    }
    for (const statement of [
      "const reader = import('" + api + "');",
      "export * from '" + api + "';",
    ]) {
      source(feature, file, statement);
      assert.match(
        check().join(' '),
        /TrainingPrograms-to-Relationships must use PROGRAM_RELATIONSHIP_READER/,
      );
    }
    source(
      feature,
      file,
      "import { TrainerAthletesService } from '#core/trainer-athlete-relationships/services/trainer-athletes.service';",
    );
    assert.match(check().join(' '), /TrainingPrograms-to-Relationships must use public-api/);
    source(feature, file, "import type { ProgramRelationshipReader } from '" + api + "';");
    assert.deepEqual(check(), []);
    source(feature, file, token);
    assert.deepEqual(check(), []);
  });
});

test('R4d.1 restricts membership reader dependency to the private Admin Auth shadow service', () => {
  fixture(({ module, source, check }) => {
    const file = 'services/admin-membership-shadow.service.ts';
    module('accounts');
    module('authentication');
    source(
      'authentication',
      file,
      "import { ADMIN_MEMBERSHIP_READER, type AdminMembershipReader } from '#core/accounts/public-api';",
    );
    assert.match(check().join(' '), /ADMIN_MEMBERSHIP_READER requires AccountsModule/);
    assert.match(check().join(' '), /ADMIN_MEMBERSHIP_READER must be exported/);
    module(
      'accounts',
      '@Module({ exports: [ADMIN_MEMBERSHIP_READER, UsersAuthFacade] }) export class AccountsModule {}',
    );
    module(
      'authentication',
      "import { AccountsModule } from '#core/accounts/accounts.module';\n" +
        '@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
    );
    assert.deepEqual(check(), []);
    source(
      'authentication',
      'services/credentials.service.ts',
      "import { ADMIN_MEMBERSHIP_READER } from '#core/accounts/public-api';",
    );
    assert.match(check().join(' '), /must use UsersAuthFacade as a named value/);
    source(
      'authentication',
      'services/credentials.service.ts',
      "import { UsersAuthFacade } from '#core/accounts/public-api';",
    );
    source(
      'authentication',
      file,
      "import { ADMIN_MEMBERSHIP_READER, UsersAuthFacade } from '#core/accounts/public-api';",
    );
    assert.match(check().join(' '), /must use ADMIN_MEMBERSHIP_READER as a named value/);
  });
});

test('R4d.2b permits the narrow reader only in the explicit persisted Admin session boundary', () => {
  fixture(({ module, source, check }) => {
    module(
      'accounts',
      '@Module({ exports: [ADMIN_MEMBERSHIP_READER] }) export class AccountsModule {}',
    );
    module(
      'authentication',
      "import { AccountsModule } from '#core/accounts/accounts.module';\n" +
        '@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
    );
    const file = 'services/persisted-admin-session-authority.service.ts';
    source(
      'authentication',
      file,
      "import { ADMIN_MEMBERSHIP_READER, type AdminMembershipReader } from '#core/accounts/public-api';",
    );
    assert.deepEqual(check(), []);
    source('authentication', file, "import { UsersService } from '#core/accounts/public-api';");
    assert.match(check().join(' '), /must use ADMIN_MEMBERSHIP_READER as a named value/);
    source(
      'authentication',
      file,
      "import { AdminMembershipRepository } from '#core/accounts/repositories/admin-membership.repository';",
    );
    assert.match(check().join(' '), /Authentication-to-Accounts must use public-api/);
  });
});

test.each([
  ['authentication', 'services/credentials.service.ts', 'UsersAuthFacade'],
  ['authentication', 'services/admin-membership-shadow.service.ts', 'ADMIN_MEMBERSHIP_READER'],
  ['workouts', 'services/workouts.service.ts', 'ACCOUNT_CAPABILITIES_READER'],
  ['workout-analytics', 'services/workout-analytics.service.ts', 'ACCOUNT_CAPABILITIES_READER'],
  ['exercises', 'services/exercises.service.ts', 'ACCOUNT_CAPABILITIES_READER'],
  ['training-programs', 'services/example.service.ts', 'ACCOUNT_CAPABILITIES_READER'],
  ['trainer-athlete-relationships', 'services/example.service.ts', 'ACCOUNT_CAPABILITIES_READER'],
])('requires literal AccountsModule registration for %s %s', (consumer, file, token) => {
  fixture(({ module, source, check }) => {
    module('accounts', '@Module({ exports: [' + token + '] }) export class AccountsModule {}');
    source(consumer, file, 'import { ' + token + " } from '#core/accounts/public-api';");
    const importPath = "'#core/accounts/accounts.module'";
    const imported = 'import { AccountsModule } from ' + importPath + ';';
    for (const invalid of [
      imported,
      imported + '\n@Module({ imports: [OtherModule] }) export class ConsumerModule {}',
      'import type { AccountsModule } from ' +
        importPath +
        ';\n@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
      'import { type AccountsModule } from ' +
        importPath +
        ';\n@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
      'import { OtherModule as AccountsModule } from ' +
        importPath +
        ';\n@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
    ]) {
      module(consumer, invalid);
      assert.match(check().join(' '), /requires AccountsModule/);
    }
    module(
      consumer,
      imported + '\n@Module({ imports: [AccountsModule] }) export class ConsumerModule {}',
    );
    assert.deepEqual(check(), []);
    module(
      consumer,
      'import { AccountsModule as IdentityModule } from ' +
        importPath +
        ';\n' +
        '@Module({ imports: [IdentityModule] }) export class ConsumerModule {}',
    );
    assert.deepEqual(check(), []);
  });
});

test('SA03a reports unused legacy allowances when imports or files disappear', () => {
  fixture(({ module, source, check }) => {
    module('trainer-onboarding');
    const file = 'domain/trainer-application.lifecycle.ts';
    const allowance = "import type { TrainerApplicationStatus } from '#prisma/client';";
    source('trainer-onboarding', file, allowance);
    const audit = () => check({ checkLegacyUsage: true });
    const target = 'src/core/trainer-onboarding/' + file + ': unused legacy inner import allowance';
    assert.equal(
      audit().some((error) => error.startsWith(target)),
      false,
    );

    source('trainer-onboarding', file, 'export type Status = string;');
    assert.match(
      audit().join('\n'),
      /trainer-application.lifecycle.ts: unused legacy inner import allowance/,
    );

    source(
      'trainer-onboarding',
      file,
      "export type { TrainerApplicationStatus } from '#prisma/client';",
    );
    const errors = audit().join('\n');
    assert.match(errors, /clean architecture domain import/);
    assert.match(errors, /trainer-application.lifecycle.ts: unused legacy inner import allowance/);
  });
});

test('SA03a reports allowances for missing legacy files and features', () => {
  fixture(({ module, check }) => {
    module('unrelated');
    const errors = check({ checkLegacyUsage: true }).join('\n');
    assert.match(
      errors,
      /src\/core\/trainer-onboarding\/domain\/trainer-application.lifecycle.ts: unused legacy/,
    );
    assert.match(
      errors,
      /src\/core\/notifications\/domain\/notification-inbox.policy.ts: unused legacy/,
    );
  });
});
