import { MEDIA_FILE_TYPES_LOCAL } from '@any-listen/common/constants'
import { showNotify } from '@ui/components/apis/notify'
import {
  addListMusics,
  getListMusics,
  setFetchingListStatus,
  updateListMusicsPosition,
} from '@ui/modules/musicLibrary/store/actions'
import { settingState } from '@ui/modules/setting/store/state'
import { showOpenDialog } from '@ui/shared/ipc/app'
import { createLocalMusicInfos } from '@ui/shared/ipc/music'
import { ports } from '@porting/ports'
import { t, tm } from '@porting/ui/i18n'

export async function importLocalMusic(listId: string, fromFolder: boolean) {
  const extensions = [...MEDIA_FILE_TYPES_LOCAL]
  const { canceled, filePaths } = await showOpenDialog({
    title: t(fromFolder ? 'user_list__select_local_file_folder' : 'user_list__select_local_file'),
    buttonLabel: tm(fromFolder ? 'mobile__library_import_folder' : 'mobile__library_import_files'),
    properties: fromFolder ? ['openDirectory'] : ['openFile', 'multiSelections'],
    filters: [{ name: 'Media File', extensions }],
  })
  if (canceled || !filePaths.length) return

  setFetchingListStatus(listId, true)
  try {
    const paths = fromFolder ? [] : filePaths
    if (fromFolder) {
      const scan = await ports.fs.listTree(filePaths[0], { fileExtFilter: extensions }, (entries) => {
        for (const entry of entries) {
          if (entry.isFile) paths.push(entry.path)
        }
      })
      if (scan.canceled) return
      paths.sort()
    }
    if (!paths.length) {
      showNotify(tm('mobile__library_import_folder_empty'))
      return
    }

    const importedIds: string[] = []
    for (let start = 0; start < paths.length; start += 100) {
      const musicInfos = await createLocalMusicInfos(paths.slice(start, start + 100))
      if (!musicInfos.length) continue
      await addListMusics(listId, musicInfos)
      importedIds.push(...musicInfos.map(({ id }) => id))
    }
    if (importedIds.length) {
      const musics = await getListMusics(listId, true)
      const targetIds = new Set(musics.map(({ id }) => id))
      const ids = importedIds.filter((id) => targetIds.has(id))
      if (ids.length) {
        await updateListMusicsPosition({
          ids,
          listId,
          position: settingState.setting['list.addMusicLocationType'] === 'top' ? 0 : musics.length - 1,
        })
      }
    }

    const count = paths.length - importedIds.length
    const message =
      count === 0
        ? t('user_list__add_local_file_successfull', { num: paths.length })
        : count === paths.length
          ? t('user_list__add_local_file_failed', { num: paths.length })
          : t('user_list__add_local_file_success_part', { all: paths.length, count })
    showNotify(message)
  } finally {
    setFetchingListStatus(listId, false)
  }
}
