import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, cleanup, act } from '@testing-library/react-native';
import { IntlProvider } from 'react-intl';
import { getFlatMessages } from '@ovranto/i18n';
import { OwnTemplateLibraryScreen } from '@/screens/workouts/ui/own-template-library-screen';
import { OwnTemplateScreen } from '@/screens/workouts/ui/received-templates-screen';
import { useOwnLibrary, useOwnTemplate, canApplyOwn } from '@/features/workouts';
const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  clone: vi.fn(),
  mutate: vi.fn(),
  refetch: vi.fn(),
  current: vi.fn(() => true),
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: mocks.push, replace: mocks.replace }) }));
vi.mock('@/features/workouts', () => ({
  useOwnLibrary: vi.fn(),
  useOwnTemplate: vi.fn(),
  canApplyOwn: vi.fn(),
}));
const id = '123e4567-e89b-42d3-a456-000000000001',
  folderId = '123e4567-e89b-42d3-a456-000000000002',
  otherId = '123e4567-e89b-42d3-a456-000000000003',
  revision = 'a'.repeat(64);
const times = {
  createdAt: '2026-12-07T09:00:00.000Z',
  updatedAt: '2026-12-07T09:00:00.000Z',
  archivedAt: null,
};
const folder = { id: folderId, name: 'Strength folder', sortOrder: 0, ...times };
const other = { ...folder, id: otherId, name: 'Second folder', sortOrder: 1 };
const row = { id, folderId: null, title: 'Own plan', notes: null, sortOrder: 0, ...times };
const library = {
  folders: { data: [folder, other], total: 2, totalPages: 1 },
  folder: null,
  templates: { data: [row], total: 1, totalPages: 1 },
};
const query = {
  data: library,
  isSuccess: true,
  isFetching: false,
  isPaused: false,
  isError: false,
  refetch: mocks.refetch,
};
function prepare(overrides: Record<string, unknown> = {}) {
  vi.mocked(useOwnLibrary).mockReturnValue({
    query,
    scope: { isCurrent: mocks.current },
    mutation: { mutate: mocks.mutate, isPending: false },
    available: true,
    ...overrides,
  } as unknown as ReturnType<typeof useOwnLibrary>);
}
function prepareDetail({ currentRevision = revision, cloneResult = undefined as unknown } = {}) {
  vi.mocked(useOwnTemplate).mockReturnValue({
    query: { ...query, data: { revision: currentRevision, template: { ...row, exercises: [] } } },
    scope: { isCurrent: mocks.current },
    mutation: { mutate: mocks.mutate, isPending: false },
    cloneMutation: { mutate: mocks.clone, isPending: false, data: cloneResult },
    available: true,
  } as unknown as ReturnType<typeof useOwnTemplate>);
}
function wrap(node: React.ReactNode) {
  return (
    <IntlProvider locale="en" messages={getFlatMessages('en')}>
      {node}
    </IntlProvider>
  );
}
function tree() {
  return wrap(<OwnTemplateLibraryScreen />);
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.current.mockReturnValue(true);
  prepare();
});
afterEach(async () => {
  await cleanup();
});
describe('Own template mobile UI', () => {
  it('creates a folder with one press sequence and requires reload', async () => {
    const view = await render(tree());
    await fireEvent.changeText(view.getByLabelText('Folder name'), 'New folder');
    const create = view.getByTestId('own-folder-create');
    await fireEvent.press(create);
    await fireEvent.press(create);
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate.mock.calls[0]![0]).toEqual({ kind: 'create', name: 'New folder' });
    await act(async () => {
      mocks.mutate.mock.calls[0]![1].onSuccess({ kind: 'saved' });
      mocks.mutate.mock.calls[0]![1].onSettled();
    });
    expect(view.getByText('Changes confirmed. Reload the library.')).toBeTruthy();
  });
  it('reloads the root directly after archiving the selected folder', async () => {
    vi.mocked(useOwnLibrary).mockImplementation(
      ({ folderId: selected }) =>
        ({
          query: { ...query, data: { ...library, folder: selected ? folder : null } },
          scope: { isCurrent: mocks.current },
          mutation: { mutate: mocks.mutate, isPending: false },
          available: true,
        }) as unknown as ReturnType<typeof useOwnLibrary>,
    );
    const view = await render(tree());
    await fireEvent.press(view.getByText(folder.name));
    await fireEvent.press(view.getByText('Archive folder'));
    await fireEvent.press(view.getByTestId('own-folder-archive-confirm'));
    const [intent, callbacks] = mocks.mutate.mock.calls[0]!;
    expect(intent).toEqual({ kind: 'archive', id: folderId });
    await act(async () => {
      callbacks.onSuccess({ kind: 'saved' });
      callbacks.onSettled();
    });

    await fireEvent.press(view.getByText('Reload library'));

    expect(mocks.refetch).not.toHaveBeenCalled();
    expect(useOwnLibrary).toHaveBeenLastCalledWith({
      folderId: null,
      folderStatus: 'active',
      folderPage: 1,
      status: 'active',
      page: 1,
    });
    expect(view.queryByText('Changes confirmed. Reload the library.')).toBeNull();
  });

  it('refetches the root when it is already selected', async () => {
    mocks.refetch.mockResolvedValue({ isSuccess: true });
    const view = await render(tree());
    await fireEvent.press(view.getByText('Reload library'));
    expect(mocks.refetch).toHaveBeenCalledOnce();
  });

  it('sends complete reorder and hides content after denial', async () => {
    const view = await render(tree());
    await fireEvent.press(view.getByText('Move up: Second folder'));
    expect(mocks.mutate.mock.calls[0]![0]).toEqual({
      kind: 'reorder',
      expectedIds: [folderId, otherId],
      folderIds: [otherId, folderId],
    });
    await act(async () => {
      mocks.mutate.mock.calls[0]![1].onSuccess({ kind: 'forbidden' });
      mocks.mutate.mock.calls[0]![1].onSettled();
    });
    expect(view.queryByText('Own plan')).toBeNull();
  });
  it('opens an owned detail and hides stale offline data', async () => {
    const view = await render(tree());
    await fireEvent.press(view.getByTestId('own-template-open-' + id));
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: '/workouts/my-templates/[templateId]',
      params: { templateId: id },
    });
    prepare({ available: false });
    await view.rerender(tree());
    expect(view.queryByText('Own plan')).toBeNull();
  });
  it.each(['page', 'folderPage'] as const)('recovers an out-of-range %s', async (field) => {
    const list = field === 'page' ? 'templates' : 'folders';
    const folderList = field === 'folderPage';
    let totalPages = 3;
    vi.mocked(useOwnLibrary).mockImplementation(
      (filters) =>
        ({
          query: {
            ...query,
            data: {
              ...library,
              [list]: {
                ...library[list],
                data: filters[field] > totalPages ? [] : library[list].data,
                totalPages,
              },
            },
          },
          scope: { isCurrent: mocks.current },
          mutation: { mutate: mocks.mutate, isPending: false },
          available: true,
        }) as unknown as ReturnType<typeof useOwnLibrary>,
    );
    const view = await render(tree());
    if (folderList) {
      await fireEvent.press(view.getAllByText('Archived')[0]!);
    }
    await fireEvent.press(view.getByText('Next'));
    await fireEvent.press(view.getByText('Next'));
    expect(useOwnLibrary).toHaveBeenLastCalledWith(expect.objectContaining({ [field]: 3 }));

    totalPages = 2;
    await view.rerender(tree());

    expect(useOwnLibrary).toHaveBeenLastCalledWith(
      expect.objectContaining({ [field]: 2, folderStatus: folderList ? 'archived' : 'active' }),
    );
    expect(view.getByText(folderList ? folder.name : row.title)).toBeTruthy();
  });

  it.each([true, false])(
    'opens a confirmed copy only in the current account (%s)',
    async (current) => {
      prepareDetail();
      const detail = wrap(<OwnTemplateScreen id={id} />);
      const view = await render(detail);
      await fireEvent.press(view.getByTestId('own-template-clone'));
      expect(mocks.clone).not.toHaveBeenCalled();

      await fireEvent.changeText(view.getByLabelText('Copy name'), ' Plan copy ');
      const confirm = view.getByTestId('own-template-clone-confirm');
      await fireEvent.press(confirm);
      await fireEvent.press(confirm);
      expect(mocks.clone).toHaveBeenCalledOnce();
      const [intent, callbacks] = mocks.clone.mock.calls[0]!;
      expect(intent).toEqual({ revision, title: 'Plan copy' });
      expect(mocks.replace).not.toHaveBeenCalled();

      mocks.current.mockReturnValue(current);
      await act(async () => callbacks.onSuccess({ kind: 'saved', id: otherId }));
      if (current) {
        expect(mocks.replace).toHaveBeenCalledExactlyOnceWith({
          pathname: '/workouts/my-templates/[templateId]',
          params: { templateId: otherId },
        });
      } else {
        expect(mocks.replace).not.toHaveBeenCalled();
      }
    },
  );

  it('requires fresh confirmation if the reviewed template revision changes', async () => {
    prepareDetail();
    const detail = () => wrap(<OwnTemplateScreen id={id} />);
    const view = await render(detail());
    await fireEvent.press(view.getByTestId('own-template-clone'));
    await fireEvent.changeText(view.getByLabelText('Copy name'), 'Plan copy');

    prepareDetail({ currentRevision: 'b'.repeat(64) });
    await view.rerender(detail());

    expect(view.queryByTestId('own-template-clone-confirm')).toBeNull();
    expect(mocks.clone).not.toHaveBeenCalled();
  });

  it('keeps cloning disabled after an unconfirmed write', async () => {
    prepareDetail({ cloneResult: { kind: 'uncertain' } });
    const view = await render(wrap(<OwnTemplateScreen id={id} />));
    expect(
      view.getByText('Result not confirmed. Review the library before retrying.'),
    ).toBeTruthy();
    expect(view.getByTestId('own-template-clone').props.accessibilityState.disabled).toBe(true);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('shows incomplete and archived templates without apply controls', async () => {
    vi.mocked(canApplyOwn).mockReturnValue(false);
    const resource = {
      query: { ...query, data: { revision, template: { ...row, exercises: [] } } },
      scope: { isCurrent: mocks.current },
      mutation: { mutate: mocks.mutate, isPending: false },
      cloneMutation: { mutate: mocks.clone, isPending: false },
      available: true,
    };
    vi.mocked(useOwnTemplate).mockReturnValue(
      resource as unknown as ReturnType<typeof useOwnTemplate>,
    );
    const view = await render(wrap(<OwnTemplateScreen id={id} />));
    expect(
      view.getByText(
        'Creating a workout requires at least one exercise and one set in each exercise.',
      ),
    ).toBeTruthy();
    expect(view.queryByTestId('received-template-apply')).toBeNull();
    expect(view.getByTestId('own-template-clone')).toBeTruthy();
    vi.mocked(useOwnTemplate).mockReturnValue({
      ...resource,
      query: {
        ...resource.query,
        data: { revision, template: { ...row, archivedAt: times.updatedAt, exercises: [] } },
      },
    } as unknown as ReturnType<typeof useOwnTemplate>);
    await view.rerender(wrap(<OwnTemplateScreen id={id} />));
    expect(view.getByText('Archived template is read-only.')).toBeTruthy();
    expect(view.queryByTestId('own-template-clone')).toBeNull();
  });
});
