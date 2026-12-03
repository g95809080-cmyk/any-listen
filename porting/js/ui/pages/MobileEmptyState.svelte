<script lang="ts">
  import SvgIcon from '@ui/components/base/SvgIcon.svelte'
  import { tm } from '@porting/ui/i18n'
</script>

<div class="empty">
  <SvgIcon name="music_library" />
  <p class="empty-title">{tm('mobile__library_empty_title')}</p>
</div>

<style lang="less">
  .empty {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    // 视觉重心略高于几何中心；小屏上不让它漂太多
    padding: 0 24px max(12%, 24px);
    text-align: center;

    // `SvgIcon` 的默认尺寸是 1.2em，这里直接覆盖成 64dp（1 CSS px = 1 dp）
    :global(.svg-icon) {
      width: 64px;
      height: 64px;
      margin-bottom: 16px;
      color: var(--color-font-label);
      opacity: 0.35;
    }
  }

  .empty-title {
    margin: 0;
    font-size: 17px;
    font-weight: 600;
    color: var(--color-font);
  }

</style>
