<script setup>
import Bloco from '../comum/Bloco.vue';
import FormRestaurar from '../FormRestaurar.vue';
import BackupCompleto from './BackupCompleto.vue';
import CodigoIdentidade from './CodigoIdentidade.vue';
</script>

<template>
  <BackupCompleto />
  <Bloco titulo="Restaurar">
    <p class="ajuda">
      Abra um arquivo .faladai (backup completo) ou um código de identidade — ou cole o código abaixo. Evite usar a mesma identidade em
      dois aparelhos ao mesmo tempo.
    </p>
    <FormRestaurar />
  </Bloco>
  <CodigoIdentidade />
</template>
