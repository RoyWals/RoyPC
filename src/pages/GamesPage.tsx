import { useMemo, useState } from 'react';
import {
  Check,
  Download,
  Flame,
  FolderPlus,
  Gamepad2,
  Grid,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  api,
  formatBytes,
  GameItem,
  GameLibraryResponse,
  LibraryUserData,
} from '../lib/api';

const PLATFORM_LABELS: Record<GameItem['platform'], string> = {
  steam: 'Steam',
  epic: 'Epic Games',
  battlenet: 'Battle.net',
  minecraft: 'Minecraft',
  roblox: 'Roblox',
  custom: 'Своя игра',
};

const PLATFORM_COLORS: Record<GameItem['platform'], string> = {
  steam: 'from-sky-900/70 to-[#0D0C14]',
  epic: 'from-zinc-800/80 to-[#0D0C14]',
  battlenet: 'from-blue-900/70 to-[#0D0C14]',
  minecraft: 'from-emerald-900/70 to-[#0D0C14]',
  roblox: 'from-rose-900/70 to-[#0D0C14]',
  custom: 'from-violet-900/70 to-[#0D0C14]',
};

interface GamesPageProps {
  library: GameLibraryResponse | null;
  scanning: boolean;
  onRefresh: () => void;
  onSaveUserData: (data: LibraryUserData) => Promise<void>;
}

export function GamesPage({
  library,
  scanning,
  onRefresh,
  onSaveUserData,
}: GamesPageProps) {
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<
    'all' | 'installed' | 'favorites'
  >('all');
  const [platformFilter, setPlatformFilter] = useState<string>('all');
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(
    null,
  );
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);

  const selectGame = (id: string | null) => {
    setShowColPicker(false);
    setSelectedGameId(id);
  };

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [addTab, setAddTab] = useState<'custom' | 'roblox' | 'minecraft'>(
    'custom',
  );
  const [newName, setNewName] = useState('');
  const [newPathOrId, setNewPathOrId] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const [showNewCol, setShowNewCol] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [showColPicker, setShowColPicker] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<GameItem | null>(null);
  const [showSteamOverride, setShowSteamOverride] = useState(false);
  const [steamInput, setSteamInput] = useState('');
  const [savingData, setSavingData] = useState(false);

  const safeSaveUserData = async (next: LibraryUserData) => {
    if (!library || savingData) return;
    setSavingData(true);
    try {
      await onSaveUserData(next);
    } finally {
      setSavingData(false);
    }
  };

  const games = library?.games ?? [];
  const userData: LibraryUserData = library?.userData ?? {
    collections: [],
    favorites: [],
    customGames: [],
    robloxPlaces: [],
    customMinecraftClients: [],
    autoGameModeOnLaunch: false,
  };

  const filteredGames = useMemo(() => {
    const q = search.trim().toLowerCase();
    const activeCol = activeCollectionId
      ? userData.collections.find((c) => c.id === activeCollectionId)
      : null;

    return games.filter((g) => {
      if (filterMode === 'installed' && !g.installed) return false;
      if (
        filterMode === 'favorites' &&
        !userData.favorites.includes(g.id)
      ) {
        return false;
      }
      if (platformFilter !== 'all' && g.platform !== platformFilter) {
        return false;
      }
      if (activeCol && !activeCol.gameIds.includes(g.id)) {
        return false;
      }
      if (q && !g.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [
    games,
    search,
    filterMode,
    platformFilter,
    activeCollectionId,
    userData,
  ]);

  const selectedGame = useMemo(
    () => games.find((g) => g.id === selectedGameId) ?? null,
    [games, selectedGameId],
  );

  const handleLaunch = async (game: GameItem, mcClientPath?: string) => {
    setLaunchError(null);
    try {
      await api.launchGame(game.launchTarget, mcClientPath);
    } catch (e) {
      setLaunchError(String(e));
    }
  };

  const toggleFavorite = async (gameId: string) => {
    const exists = userData.favorites.includes(gameId);
    const nextFavs = exists
      ? userData.favorites.filter((id) => id !== gameId)
      : [...userData.favorites, gameId];
    await safeSaveUserData({ ...userData, favorites: nextFavs });
  };

  const toggleGameInCollection = async (colId: string, gameId: string) => {
    const nextCols = userData.collections.map((c) => {
      if (c.id !== colId) return c;
      const has = c.gameIds.includes(gameId);
      return {
        ...c,
        gameIds: has
          ? c.gameIds.filter((id) => id !== gameId)
          : [...c.gameIds, gameId],
      };
    });
    await safeSaveUserData({ ...userData, collections: nextCols });
  };

  const handleCreateCollection = async () => {
    const trimmed = newColName.trim();
    if (!trimmed || !library || savingData) return;
    const id = `col-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    await safeSaveUserData({
      ...userData,
      collections: [
        ...userData.collections,
        { id, name: trimmed, gameIds: [] },
      ],
    });
    setNewColName('');
    setShowNewCol(false);
    setActiveCollectionId(id);
  };

  const handleDeleteCollection = async (colId: string) => {
    await safeSaveUserData({
      ...userData,
      collections: userData.collections.filter((c) => c.id !== colId),
    });
    if (activeCollectionId === colId) setActiveCollectionId(null);
  };

  const handleAddSubmit = async () => {
    if (!library || savingData) return;
    const name = newName.trim();
    const val = newPathOrId.trim();
    if (!name || !val) {
      setAddError('Заполните название и путь/ссылку.');
      return;
    }

    const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (addTab === 'custom') {
      await safeSaveUserData({
        ...userData,
        customGames: [
          ...userData.customGames,
          { id: `custom-${uid}`, name, exePath: val },
        ],
      });
    } else if (addTab === 'roblox') {
      const match = val.match(/games\/(\d+)/);
      const placeId = match ? match[1] : val.replace(/\D/g, '');
      if (!placeId) {
        setAddError('Не найден цифровой ID плейса в ссылке Roblox.');
        return;
      }
      await safeSaveUserData({
        ...userData,
        robloxPlaces: [
          ...userData.robloxPlaces,
          { id: `rbx-place-${uid}`, name, placeId },
        ],
      });
    } else {
      await safeSaveUserData({
        ...userData,
        customMinecraftClients: [
          ...userData.customMinecraftClients,
          {
            id: `mc-${uid}`,
            name,
            exePath: val,
            source: 'custom',
          },
        ],
      });
    }

    setAddError(null);
    setNewName('');
    setNewPathOrId('');
    setShowAddModal(false);
    onRefresh();
  };

  const handleRemoveCustomMinecraft = async (clientId: string) => {
    await safeSaveUserData({
      ...userData,
      customMinecraftClients: userData.customMinecraftClients.filter(
        (c) => c.id !== clientId,
      ),
      defaultMinecraftClientId:
        userData.defaultMinecraftClientId === clientId
          ? undefined
          : userData.defaultMinecraftClientId,
    });
    onRefresh();
  };

  const handleDeleteGame = async (game: GameItem) => {
    if (game.platform === 'custom') {
      await safeSaveUserData({
        ...userData,
        customGames: userData.customGames.filter((g) => g.id !== game.id),
        favorites: userData.favorites.filter((id) => id !== game.id),
        collections: userData.collections.map((c) => ({
          ...c,
          gameIds: c.gameIds.filter((id) => id !== game.id),
        })),
      });
      setSelectedGameId(null);
      onRefresh();
    } else if (game.id.startsWith('rbx-place-')) {
      await safeSaveUserData({
        ...userData,
        robloxPlaces: userData.robloxPlaces.filter((p) => p.id !== game.id),
        favorites: userData.favorites.filter((id) => id !== game.id),
        collections: userData.collections.map((c) => ({
          ...c,
          gameIds: c.gameIds.filter((id) => id !== game.id),
        })),
      });
      setSelectedGameId(null);
      onRefresh();
    } else if (game.uninstallTarget) {
      await api.uninstallLibraryGame(game.platform, game.uninstallTarget);
    }
    setConfirmDelete(null);
  };

  const setDefaultMinecraft = async (clientId: string) => {
    await safeSaveUserData({
      ...userData,
      defaultMinecraftClientId: clientId,
    });
    onRefresh();
  };

  return (
    <div className="flex h-full gap-4 overflow-hidden">
      {/* Steam-style Left Library Sidebar */}
      <aside className="flex w-60 shrink-0 flex-col rounded-2xl border border-white/8 bg-[#0B0A12] p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск по играм..."
            className="w-full rounded-xl border border-white/10 bg-black/40 py-1.5 pl-8 pr-3 text-xs text-white placeholder-zinc-500 outline-none focus:border-violet-500/50"
          />
        </div>

        {/* Quick filter tabs */}
        <div className="mt-2.5 grid grid-cols-3 gap-1 rounded-xl border border-white/6 bg-black/30 p-1 text-[11px]">
          {(
            [
              ['all', 'Все'],
              ['installed', 'На ПК'],
              ['favorites', 'Избр.'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setFilterMode(id)}
              className={`rounded-lg py-1 font-medium transition ${
                filterMode === id
                  ? 'bg-violet-600/30 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Platform filter */}
        <div className="mt-2.5 flex flex-wrap gap-1">
          {[
            ['all', 'Все'],
            ['steam', 'Steam'],
            ['epic', 'Epic'],
            ['battlenet', 'Battle.net'],
            ['minecraft', 'Minecraft'],
            ['roblox', 'Roblox'],
            ['custom', 'Свои'],
          ].map(([id, label]) => (
            <button
              key={id}
              onClick={() => setPlatformFilter(id)}
              className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                platformFilter === id
                  ? 'bg-violet-600 text-white'
                  : 'bg-white/5 text-zinc-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Collections */}
        <div className="mt-3 border-t border-white/8 pt-2.5">
          <div className="flex items-center justify-between px-1">
            <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              <Layers className="h-3 w-3 text-violet-400" /> Коллекции
            </span>
            <button
              onClick={() => setShowNewCol((v) => !v)}
              className="rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white"
              title="Создать коллекцию"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          </div>

          {showNewCol && (
            <div className="mt-1.5 flex gap-1">
              <input
                type="text"
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleCreateCollection()}
                placeholder="Название..."
                className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-[11px] text-white outline-none"
              />
              <button
                onClick={handleCreateCollection}
                className="rounded-lg bg-violet-600 px-2 py-1 text-[11px] font-semibold text-white"
              >
                Ок
              </button>
            </div>
          )}

          {userData.collections.length > 0 && (
            <div className="mt-1.5 space-y-0.5">
              {userData.collections.map((col) => (
                <div
                  key={col.id}
                  className={`group flex items-center justify-between rounded-lg px-2 py-1 text-xs transition ${
                    activeCollectionId === col.id
                      ? 'bg-violet-600/25 text-white'
                      : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
                  }`}
                >
                  <button
                    onClick={() =>
                      setActiveCollectionId((prev) =>
                        prev === col.id ? null : col.id,
                      )
                    }
                    className="flex-1 truncate text-left"
                  >
                    {col.name} ({col.gameIds.length})
                  </button>
                  <button
                    onClick={() => handleDeleteCollection(col.id)}
                    className="hidden text-zinc-500 hover:text-rose-400 group-hover:block"
                    title="Удалить коллекцию"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Scrollable game list */}
        <div className="mt-2.5 flex-1 space-y-0.5 overflow-y-auto border-t border-white/8 pt-2 pr-1">
          {filteredGames.map((g) => {
            const selected = selectedGameId === g.id;
            const isFav = userData.favorites.includes(g.id);
            return (
              <button
                key={g.id}
                onClick={() => selectGame(g.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                  selected
                    ? 'bg-gradient-to-r from-violet-600/30 to-rose-600/15 text-white'
                    : g.installed
                      ? 'text-zinc-200 hover:bg-white/5'
                      : 'text-zinc-500 hover:bg-white/5 hover:text-zinc-300'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      g.installed ? 'bg-emerald-400' : 'bg-zinc-600'
                    }`}
                  />
                  <span className="truncate">{g.name}</span>
                </span>
                {isFav && (
                  <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />
                )}
              </button>
            );
          })}
        </div>

        {library?.steamProfilePrivate && (
          <div className="mt-2 rounded-xl border border-amber-500/25 bg-amber-950/20 p-2 text-[10px] text-amber-200">
            Профиль Steam скрыт — показаны только установленные игры.{' '}
            <button
              onClick={() => {
                setSteamInput(userData.steamProfileOverride ?? '');
                setShowSteamOverride(true);
              }}
              className="underline hover:text-white"
            >
              Указать вручную
            </button>
          </div>
        )}
      </aside>

      {/* Right Content Area */}
      <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-hidden">
        {/* Top Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {selectedGame && (
              <button
                onClick={() => selectGame(null)}
                className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#12101B] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-violet-500/40"
              >
                <Grid className="h-3.5 w-3.5 text-violet-400" />
                Вся полка
              </button>
            )}
            <h2 className="text-lg font-bold tracking-tight text-white">
              {selectedGame ? selectedGame.name : 'Мои игры'}
            </h2>
            {!selectedGame && (
              <span className="rounded-lg bg-white/5 px-2 py-0.5 text-xs text-zinc-400">
                {filteredGames.length}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() =>
                safeSaveUserData({
                  ...userData,
                  autoGameModeOnLaunch: !userData.autoGameModeOnLaunch,
                })
              }
              className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                userData.autoGameModeOnLaunch
                  ? 'border-rose-500/50 bg-rose-600/20 text-rose-200'
                  : 'border-white/10 bg-[#12101B] text-zinc-400 hover:text-zinc-200'
              }`}
              title="Автоматически включать Игровой режим при запуске игры"
            >
              <Flame className="h-3.5 w-3.5" />
              Игровой режим при запуске
            </button>

            <button
              onClick={() => setShowAddModal(true)}
              className="flex items-center gap-1.5 rounded-xl border border-violet-500/40 bg-violet-600/20 px-3 py-1.5 text-xs font-semibold text-violet-100 hover:bg-violet-600/35"
            >
              <Plus className="h-3.5 w-3.5" />
              Добавить
            </button>

            <button
              onClick={onRefresh}
              disabled={scanning}
              className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#12101B] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-violet-500/40 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-violet-400 ${
                  scanning ? 'animate-spin' : ''
                }`}
              />
              {scanning ? 'Поиск...' : 'Обновить'}
            </button>
          </div>
        </div>

        {launchError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 px-3.5 py-2 text-xs text-rose-200">
            {launchError}
          </div>
        )}

        {/* Detail View OR Steam Shelf Grid */}
        {selectedGame ? (
          <div className="flex-1 overflow-y-auto pr-1">
            <div className="rounded-2xl border border-white/10 bg-[#0D0C14]">
              {/* Steam-style Hero Banner */}
              <div
                className={`relative flex h-56 items-end rounded-t-2xl bg-gradient-to-br ${
                  PLATFORM_COLORS[selectedGame.platform]
                } p-6`}
              >
                {selectedGame.heroUrl && (
                  <img
                    key={selectedGame.id}
                    src={selectedGame.heroUrl}
                    alt={selectedGame.name}
                    className="absolute inset-0 h-full w-full rounded-t-2xl object-cover opacity-45"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display =
                        'none';
                    }}
                  />
                )}
                <div className="absolute inset-0 rounded-t-2xl bg-gradient-to-t from-[#0D0C14] via-[#0D0C14]/50 to-transparent" />

                <div className="relative z-10 flex w-full flex-wrap items-end justify-between gap-4">
                  <div>
                    <span className="inline-block rounded-md bg-violet-600/35 px-2.5 py-0.5 text-[11px] font-semibold text-violet-200 backdrop-blur-sm">
                      {PLATFORM_LABELS[selectedGame.platform]}
                    </span>
                    <h1 className="mt-1.5 text-3xl font-extrabold tracking-tight text-white">
                      {selectedGame.name}
                    </h1>
                    <div className="mt-1 flex flex-wrap gap-3 text-xs text-zinc-300">
                      {selectedGame.playtimeHours != null && (
                        <span>
                          Наиграно: {selectedGame.playtimeHours.toFixed(1)} ч
                        </span>
                      )}
                      {selectedGame.sizeBytes != null && (
                        <span>
                          Размер: {formatBytes(selectedGame.sizeBytes)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {selectedGame.installed ? (
                      <button
                        onClick={() => handleLaunch(selectedGame)}
                        className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow-lg shadow-emerald-950/50 transition hover:brightness-110"
                      >
                        <Play className="h-4 w-4 fill-white" />
                        Играть
                      </button>
                    ) : selectedGame.installTarget ? (
                      <button
                        onClick={() =>
                          api.installLibraryGame(selectedGame.installTarget!)
                        }
                        className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-rose-600 px-6 py-2.5 text-sm font-bold text-white transition hover:brightness-110"
                      >
                        <Download className="h-4 w-4" />
                        Установить
                      </button>
                    ) : null}

                    <button
                      onClick={() => toggleFavorite(selectedGame.id)}
                      className={`rounded-xl border p-2.5 transition ${
                        userData.favorites.includes(selectedGame.id)
                          ? 'border-amber-400/50 bg-amber-500/20 text-amber-300'
                          : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                      }`}
                      title="В избранное"
                    >
                      <Star
                        className={`h-4 w-4 ${
                          userData.favorites.includes(selectedGame.id)
                            ? 'fill-amber-400'
                            : ''
                        }`}
                      />
                    </button>

                    <div className="relative">
                      <button
                        onClick={() => setShowColPicker((v) => !v)}
                        className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-xs font-medium text-zinc-200 hover:bg-white/10"
                      >
                        <Layers className="h-4 w-4 text-violet-400" />
                        Коллекции
                      </button>
                      {showColPicker && (
                        <div className="absolute right-0 top-12 z-20 w-52 rounded-xl border border-white/15 bg-[#12101B] p-2 shadow-2xl">
                          {userData.collections.length === 0 ? (
                            <p className="p-2 text-[11px] text-zinc-400">
                              Сначала создайте коллекцию слева.
                            </p>
                          ) : (
                            userData.collections.map((col) => {
                              const inCol = col.gameIds.includes(
                                selectedGame.id,
                              );
                              return (
                                <button
                                  key={col.id}
                                  onClick={() =>
                                    toggleGameInCollection(
                                      col.id,
                                      selectedGame.id,
                                    )
                                  }
                                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-white/10"
                                >
                                  <span className="truncate">{col.name}</span>
                                  {inCol && (
                                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                                  )}
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>

                    {selectedGame.canUninstall && (
                      <button
                        onClick={() => setConfirmDelete(selectedGame)}
                        className="rounded-xl border border-white/10 bg-white/5 p-2.5 text-zinc-400 hover:border-rose-500/40 hover:text-rose-400"
                        title="Удалить игру"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Special Multi-Client Minecraft Selector */}
              {selectedGame.id === 'minecraft-hub' && (
                <div className="border-t border-white/8 p-6">
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-bold text-white">
                        Выберите клиент / сервер Minecraft
                      </h3>
                      <p className="text-xs text-zinc-400">
                        Запускайте любой найденный лаунчер в 1 клик или задайте клиент по умолчанию
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        setAddTab('minecraft');
                        setShowAddModal(true);
                      }}
                      className="flex items-center gap-1.5 rounded-xl border border-violet-500/35 bg-violet-600/15 px-3 py-1.5 text-xs font-medium text-violet-200 hover:bg-violet-600/30"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Добавить клиент (.exe)
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {selectedGame.minecraftClients.map((client) => {
                      const isDefault =
                        selectedGame.defaultMinecraftId === client.id;
                      return (
                        <div
                          key={client.id}
                          className={`flex flex-col justify-between rounded-xl border p-3.5 transition ${
                            isDefault
                              ? 'border-emerald-500/45 bg-emerald-950/20'
                              : 'border-white/8 bg-black/30 hover:border-violet-500/35'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-bold text-white">
                                {client.name}
                              </span>
                              {isDefault && (
                                <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                  По умолчанию
                                </span>
                              )}
                            </div>
                            <p className="mt-1 truncate text-[11px] text-zinc-500">
                              {client.exePath}
                            </p>
                          </div>

                          <div className="mt-3 flex items-center gap-2">
                            <button
                              onClick={() =>
                                handleLaunch(selectedGame, client.exePath)
                              }
                              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                            >
                              <Play className="h-3 w-3 fill-white" />
                              Запустить
                            </button>
                            {!isDefault && (
                              <button
                                onClick={() => setDefaultMinecraft(client.id)}
                                className="rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] text-zinc-300 hover:bg-white/10"
                              >
                                Основной
                              </button>
                            )}
                            {client.source === 'custom' && (
                              <button
                                onClick={() =>
                                  handleRemoveCustomMinecraft(client.id)
                                }
                                className="rounded-lg border border-white/10 p-1.5 text-zinc-400 hover:border-rose-500/40 hover:text-rose-400"
                                title="Убрать клиент из списка"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Steam Shelf Poster Grid */
          <div className="grid flex-1 content-start grid-cols-2 gap-3.5 overflow-y-auto pr-1 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {filteredGames.map((game) => {
              const isFav = userData.favorites.includes(game.id);
              return (
                <div
                  key={game.id}
                  onClick={() => selectGame(game.id)}
                  className={`group relative flex aspect-[2/3] cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border bg-gradient-to-br ${
                    PLATFORM_COLORS[game.platform]
                  } transition duration-200 hover:-translate-y-0.5 ${
                    game.installed
                      ? 'border-white/12 hover:border-violet-500/60'
                      : 'border-white/6 opacity-70 hover:opacity-100 hover:border-violet-500/40'
                  }`}
                >
                  {game.coverUrl && (
                    <img
                      src={game.coverUrl}
                      alt={game.name}
                      loading="lazy"
                      className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      onError={(e) => {
                        const img = e.currentTarget as HTMLImageElement;
                        if (img.src.includes('library_600x900.jpg')) {
                          img.src = img.src.replace(
                            'library_600x900.jpg',
                            'header.jpg',
                          );
                        } else {
                          img.style.display = 'none';
                        }
                      }}
                    />
                  )}

                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-black/40" />

                  {/* Top badges */}
                  <div className="relative z-10 flex items-start justify-between p-2.5">
                    <span className="rounded-md bg-black/65 px-2 py-0.5 text-[10px] font-semibold text-zinc-200 backdrop-blur-sm">
                      {PLATFORM_LABELS[game.platform]}
                    </span>
                    {isFav && (
                      <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400 drop-shadow" />
                    )}
                  </div>

                  {/* Center fallback icon if no cover */}
                  {!game.coverUrl && (
                    <div className="relative z-10 flex flex-1 items-center justify-center">
                      <Gamepad2 className="h-10 w-10 text-white/25" />
                    </div>
                  )}

                  {/* Bottom title + quick action */}
                  <div className="relative z-10 p-2.5">
                    {game.id === 'minecraft-hub' && (
                      <span className="mb-1 inline-block rounded bg-emerald-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                        {game.minecraftClients.length} кл.
                      </span>
                    )}
                    <div className="line-clamp-2 text-xs font-bold leading-snug text-white">
                      {game.name}
                    </div>
                    <div className="mt-2 opacity-0 transition group-hover:opacity-100">
                      {game.installed ? (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleLaunch(game);
                          }}
                          className="flex w-full items-center justify-center gap-1 rounded-lg bg-emerald-600 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-500"
                        >
                          <Play className="h-3 w-3 fill-white" />
                          Играть
                        </button>
                      ) : game.installTarget ? (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            api.installLibraryGame(game.installTarget!);
                          }}
                          className="flex w-full items-center justify-center gap-1 rounded-lg bg-violet-600 py-1.5 text-[11px] font-bold text-white hover:bg-violet-500"
                        >
                          <Download className="h-3 w-3" />
                          Установить
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add Game / Roblox Place / Minecraft Client Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-violet-500/35 bg-[#0D0C14] p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                Добавить в «Мои игры»
              </h3>
              <button
                onClick={() => setShowAddModal(false)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-black/30 p-1 text-xs">
              {(
                [
                  ['custom', 'Своя игра'],
                  ['roblox', 'Плейс Roblox'],
                  ['minecraft', 'Minecraft'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setAddTab(id)}
                  className={`rounded-lg py-1.5 font-medium transition ${
                    addTab === id
                      ? 'bg-violet-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-[11px] text-zinc-400">
                  Название
                </label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={
                    addTab === 'roblox'
                      ? 'Например: Brookhaven / Мой плейс'
                      : addTab === 'minecraft'
                        ? 'Например: Cristalix / Сборка'
                        : 'Например: GTA San Andreas'
                  }
                  className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white outline-none focus:border-violet-500/50"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400">
                  {addTab === 'roblox'
                    ? 'Ссылка на игру Roblox или ID плейса'
                    : 'Путь к .exe или ярлыку'}
                </label>
                <div className="mt-1 flex gap-2">
                  <input
                    type="text"
                    value={newPathOrId}
                    onChange={(e) => setNewPathOrId(e.target.value)}
                    placeholder={
                      addTab === 'roblox'
                        ? 'https://www.roblox.com/games/4924922222/...'
                        : 'C:\\Games\\...\\game.exe'
                    }
                    className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white outline-none focus:border-violet-500/50"
                  />
                  {addTab !== 'roblox' && (
                    <button
                      onClick={async () => {
                        const picked = await api.pickExeFile();
                        if (picked) setNewPathOrId(picked);
                      }}
                      className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-zinc-200 hover:bg-white/10"
                    >
                      Обзор...
                    </button>
                  )}
                </div>
              </div>
            </div>

            {addError && (
              <p className="mt-3 text-xs text-rose-400">{addError}</p>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => {
                  setAddError(null);
                  setShowAddModal(false);
                }}
                className="rounded-xl border border-white/10 px-4 py-2 text-xs text-zinc-300"
              >
                Отмена
              </button>
              <button
                onClick={handleAddSubmit}
                className="rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500"
              >
                Добавить
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Optional Steam Profile Override Modal */}
      {showSteamOverride && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-violet-500/35 bg-[#0D0C14] p-5 shadow-2xl">
            <h3 className="text-sm font-bold text-white">
              Профиль Steam для библиотеки
            </h3>
            <p className="mt-1 text-xs text-zinc-400">
              Вставьте ссылку на открытый профиль Steam или SteamID64, чтобы видеть и неустановленные игры.
            </p>
            <input
              type="text"
              value={steamInput}
              onChange={(e) => setSteamInput(e.target.value)}
              placeholder="https://steamcommunity.com/id/ваш_ник"
              className="mt-3 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white outline-none focus:border-violet-500/50"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setShowSteamOverride(false)}
                className="rounded-xl border border-white/10 px-4 py-2 text-xs text-zinc-300"
              >
                Отмена
              </button>
              <button
                onClick={async () => {
                  await safeSaveUserData({
                    ...userData,
                    steamProfileOverride: steamInput.trim() || undefined,
                  });
                  setShowSteamOverride(false);
                  onRefresh();
                }}
                className="rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white"
              >
                Сохранить и обновить
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Uninstall Confirmation Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-rose-500/35 bg-[#0D0C14] p-5 shadow-2xl">
            <h3 className="text-sm font-bold text-white">
              Удалить {confirmDelete.name}?
            </h3>
            <p className="mt-2 text-xs text-zinc-400">
              {confirmDelete.platform === 'custom' ||
              confirmDelete.id.startsWith('rbx-place-')
                ? 'Игра будет убрана из вашей библиотеки RoyPC.'
                : 'Откроется стандартное удаление игры.'}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setConfirmDelete(null)}
                className="rounded-xl border border-white/10 px-4 py-2 text-xs text-zinc-300"
              >
                Отмена
              </button>
              <button
                onClick={() => handleDeleteGame(confirmDelete)}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500"
              >
                Удалить
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
