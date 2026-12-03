<script lang="ts">
  import type { ComponentExports } from 'svelte'
  import GeneralListForm from '@ui/components/apis/listEditModal/GeneralListForm.svelte'
  import { showNotify } from '@ui/components/apis/notify'
  import Btn from '@ui/components/base/Btn.svelte'
  import Modal from '@ui/components/material/Modal.svelte'
  import { t, tm } from '@porting/ui/i18n'

  let { visible = $bindable() }: { visible: boolean } = $props()
  let form = $state<ComponentExports<typeof GeneralListForm>>()
  let saving = $state(false)

  async function createPlaylist(event: SubmitEvent) {
    event.preventDefault()
    if (!form || saving) return
    saving = true
    try {
      await form.submit()
      visible = false
    } catch (error) {
      showNotify(t('edit_list_modal__create_failed', { err: (error as Error).message }))
    } finally {
      saving = false
    }
  }
</script>

<Modal bind:visible bgclose={false} onclose={() => !saving}>
  <form class="playlist-form" onsubmit={createPlaylist}>
    <h2>{tm('mobile__library_create_playlist')}</h2>
    <GeneralListForm bind:this={form} />
    <div class="actions">
      <Btn disabled={saving} onclick={() => { visible = false }}>{t('btn_cancel')}</Btn>
      <Btn loading={saving} rawtype="submit">{t('btn_confirm')}</Btn>
    </div>
  </form>
</Modal>

<style lang="less">
  .playlist-form {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 16px;
  }

  h2 {
    margin: 0;
    font-size: 17px;
    color: var(--color-font);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;

    :global(.btn) {
      min-height: var(--touch-min);
    }
  }
</style>
