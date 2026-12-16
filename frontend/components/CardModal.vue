<template>
  <b-modal
    :key="closings"
    :model-value="modelValue"
    @update:model-value="$emit('update:modelValue', $event)"
    has-modal-card
    trap-focus
    :can-cancel="canCancel"
    ariaRole="dialog"
    ariaModal
    :ariaLabel="ariaLabel"
    @after-leave="closings++"
  >
    <slot />
  </b-modal>
</template>

<script lang="ts">
import { defineComponent, type PropType } from "vue";

/**
 * A dialog that holds a modal card.
 */
export default defineComponent({
  props: {
    modelValue: { type: Boolean, default: false },
    ariaLabel: { type: String, required: true },
    canCancel: {
      type: [Array, Boolean] as PropType<boolean | ("escape" | "x" | "outside")[]>,
      default: true,
    },
  },
  emits: ["update:modelValue"],
  data() {
    return {
      // Buefy plays a second, invisible closing animation before it removes a closed modal.
      // A modal reopened during that animation would close again and never reopen,
      // so each closing replaces the modal with a new one.
      closings: 0,
    };
  },
});
</script>
