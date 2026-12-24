declare namespace AnyListen {
  namespace DBService {
    interface DownloadMusicInfo {
      id: string
      is_complate: 0 | 1
      status: Download.DownloadTaskStatus
      status_text: string
      progress_downloaded: number
      progress_total: number
      url: string | null
      quality: string
      ext: Download.FileExt
      file_name: string
      file_path: string
      music_info: string
      position: number
    }

    type LogType = 'play'
    interface LogInfo {
      // type: 'music'
      time: number
      type: LogType
      content: string
      // meta: string | null
    }

    // interface MusicInfoOtherSource extends Omit<AnyListen.Music.MusicInfo, 'listId'> {
    //   source_id: string
    //   order: number
    // }
  }
}
