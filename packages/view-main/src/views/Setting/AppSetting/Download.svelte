<script lang="ts">
  import { onMount } from 'svelte'
  import { LIST_IDS } from '@any-listen/common/constants'
  import Btn from '@/components/base/Btn.svelte'
  import { showOpenDialog } from '@/shared/ipc/app'
  import { getAllList } from '@/modules/musicLibrary/actions'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { updateSetting } from '@/modules/setting/store/action'
  import TitleContent from '../components/TitleContent.svelte'
  import RadioGroup from '../components/RadioGroup.svelte'
  import RadioItem from '../components/RadioItem.svelte'
  import SelectionItem from '../components/SelectionItem.svelte'

  const savePath = useSettingValue('download.savePath')
  const fileName = useSettingValue('download.fileName')
  const autoImportListId = useSettingValue('download.autoImportListId')

  const fileNameOptions = [
    { value: '%name% - %singer%', label: '歌名 - 歌手' },
    { value: '%singer% - %name%', label: '歌手 - 歌名' },
    { value: '%name%', label: '歌名' },
  ] as const

  let importOptions = $state.raw<Array<{ label: string; value: string }>>([{ label: '不自动导入', value: '' }])

  onMount(async () => {
    const allList = await getAllList()
    importOptions = [
      { label: '不自动导入', value: '' },
      ...allList
        .filter((l) => l.id !== LIST_IDS.LAST_PLAYED && l.id !== LIST_IDS.LOVE && l.id !== LIST_IDS.DEFAULT)
        .map((l) => ({ label: l.name, value: l.id })),
    ]
  })

  const handleSelectSavePath = async () => {
    const result = await showOpenDialog({
      title: '选择下载保存目录',
      defaultPath: savePath.val || undefined,
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled || !result.filePaths.length) return
    await updateSetting({ 'download.savePath': result.filePaths[0] })
  }
</script>

<div class="download-setting">
  <TitleContent name="下载目录" desc="歌曲下载后的保存位置">
    <div class="path-row">
      <span class="path">{savePath.val || '未设置'}</span>
      <Btn min onclick={handleSelectSavePath}>更改</Btn>
    </div>
  </TitleContent>

  <RadioGroup name="文件命名">
    {#each fileNameOptions as opt (opt.value)}
      <RadioItem
        id={`download_fileName_${opt.value}`}
        name={opt.label}
        value={opt.value}
        checked={fileName.val === opt.value}
        onselect={(val) => {
          void updateSetting({ 'download.fileName': val })
        }}
      />
    {/each}
  </RadioGroup>

  <SelectionItem
    name="下载完成后自动导入到"
    desc="选择目标歌单后，下载完成会自动加入该歌单，方便离线播放；选择「不自动导入」则关闭"
    value={autoImportListId.val}
    list={importOptions}
    onchange={(val) => {
      void updateSetting({ 'download.autoImportListId': val as string })
    }}
  />
</div>

<style lang="less">
  .download-setting {
    display: flex;
    flex-flow: column nowrap;
  }
  .path-row {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-left: 16px;
    .path {
      flex: auto;
      min-width: 0;
      font-size: 12px;
      opacity: 0.7;
      .mixin-ellipsis-1();
    }
  }
</style>
