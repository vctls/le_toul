<template>
  <b-numberinput
    expanded
    :model-value="shown"
    :min="min"
    :max="max"
    :step="step"
    :min-step="minStep"
    controls-position="compact"
    @update:model-value="onInput"
    @blur="onBlur"
  ></b-numberinput>
</template>

<script lang="ts">
import { defineComponent } from "vue";
import { BNumberinput } from "buefy";
import { clamp } from "lodash-es";

/**
 * A number field that only emits numbers from `min` to `max`.
 * When the field loses focus, a number outside that range is replaced by the nearest bound.
 */
export default defineComponent({
  components: { BNumberinput },
  props: {
    modelValue: { type: Number, required: true },
    min: { type: Number, required: true },
    max: { type: Number, required: true },
    // How much the buttons add or subtract.
    step: { type: Number, default: 1 },
    // The precision of a typed number.
    minStep: { type: Number, default: undefined },
  },
  emits: ["update:modelValue"],
  data() {
    return {
      // Null while the field is empty.
      shown: this.modelValue as number | null,
    };
  },
  watch: {
    modelValue(value: number) {
      this.shown = value;
    },
  },
  methods: {
    onInput(value: number | null | undefined) {
      this.shown = value ?? null;
      // A number in range may start with digits that aren't, as -14 starts with -1,
      // so the field isn't corrected while the user types.
      if (value != null && value === clamp(value, this.min, this.max)) {
        this.$emit("update:modelValue", value);
      }
    },
    onBlur() {
      this.shown = clamp(this.shown ?? this.modelValue, this.min, this.max);
      this.$emit("update:modelValue", this.shown);
    },
  },
});
</script>
