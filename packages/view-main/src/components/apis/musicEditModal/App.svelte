<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { t } from '@/plugins/i18n'
  import { CANCELED_ERROR_MSG } from '@any-listen/common/constants'
  import InputItem from '@/components/material/form/InputItem.svelte'

  let {
    onafterleave,
  }: {
    onafterleave: () => void
  } = $props()

  let visible = $state(false)
  let name = $state('')
  let singer = $state('')
  let promise: [(result: { name: string; singer: string }) => void, (error: Error) => void] | null = null

  const closeModal = () => {
    visible = false
  }

  const handleConfirm = () => {
    promise?.[0]({ name: name.trim(), singer: singer.trim() })
    closeModal()
  }

  const handleCancel = () => {
    closeModal()
    promise?.[1](new Error(CANCELED_ERROR_MSG))
  }

  const handleAfterLeave = () => {
    onafterleave?.()
  }

  export const show = (musicInfo: AnyListen.Music.MusicInfoLocal) => {
    name = musicInfo.name
    singer = musicInfo.singer
    visible = true
    return new Promise<{ name: string; singer: string }>((resolve, reject) => {
      promise = [resolve, reject]
    })
  }
</script>

<Modal
  bind:visible
  teleport="#root"
  minheight="12rem"
  bgclose={false}
  closebtn={false}
  title={$t('user_list_music_menu__edit_info')}
  onafterleave={handleAfterLeave}
>
  <div class="main">
    <InputItem id="edit_music_name" name={$t('music_name')} bind:value={name} />
    <InputItem id="edit_music_singer" name={$t('music_singer')} bind:value={singer} />
  </div>
  <div class="footer">
    <Btn onclick={handleCancel}>{$t('btn_cancel')}</Btn>
    <Btn onclick={handleConfirm}>{$t('btn_confirm')}</Btn>
  </div>
</Modal>

<style lang="less">
  .main {
    flex: auto;
    min-width: 320px;
    min-height: 40px;
    padding: 15px 15px 0;
    font-size: 14px;
    white-space: pre-line;
  }

  .footer {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 15px;
    justify-content: flex-end;
    padding: 15px;

    :global(.btn) {
      min-width: 70px;
    }
  }
</style>
