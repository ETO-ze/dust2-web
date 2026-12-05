<script setup>
import {onMounted, onBeforeUnmount, ref} from 'vue';
import {mountLocalShare} from '../../../client/local-share-control.js';
import '../../../client/local-share-control.css';
const node = ref(null);
let control;
onMounted(() => { control = mountLocalShare(node.value, {lobby:true}); control.show(); });
onBeforeUnmount(() => control?.hide());
</script>

<template><div ref="node" hidden></div></template>

