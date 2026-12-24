import SingleEvent from '@any-listen/web/SimpleSingleEvent'

export const downloadActionEvent = new SingleEvent<[action: AnyListen.IPCDownload.DownloadAction]>()
