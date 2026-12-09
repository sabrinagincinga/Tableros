# Tableros de soporte Capsa

Scripts de [Violentmonkey](https://violentmonkey.github.io/) para la célula de soporte Enta en Capsa. Cada uno agrega un tablero adentro de la herramienta que ya usamos y lee los datos **con tu propia sesión**: no usa tokens, no guarda datos en ningún servidor y cada una ve lo que su usuario tiene permitido ver.

| Tablero | Dónde aparece | Instalar |
|---|---|---|
| **Horas Enta** | Jira de Capsa (`grupocapsa.atlassian.net`): botón «⏱ Horas Enta», abajo a la izquierda | [horas-enta.user.js](https://raw.githubusercontent.com/sabrinagincinga/Tableros/main/horas-enta.user.js) |
| **Tablero Soporte SGO** | Azure DevOps de Capsa: botón «Tablero», o Alt+Shift+T | [tablero-soporte-sgo.user.js](https://raw.githubusercontent.com/sabrinagincinga/Tableros/main/tablero-soporte-sgo.user.js) |

## Instalación

1. Instalar la extensión **Violentmonkey** en el navegador (Chrome, Edge, Brave o Firefox). Es de código abierto: cualquiera puede revisar qué hace. Si tenés otro gestor de scripts instalado, desactivalo: con dos activos, los scripts corren dos veces.
2. Recomendado: en los detalles de la extensión, en **Acceso a sitios**, elegir **En sitios específicos** y agregar `grupocapsa.atlassian.net`, `grupocapsa.visualstudio.com` y `dev.azure.com`. Así la extensión no corre en ninguna otra página.
3. Abrir el link de **Instalar** de la tabla y tocar **Instalar** en la pantalla de Violentmonkey. Si el link abre otro gestor, en el panel de Violentmonkey usar **+ → Instalar desde URL** y pegarlo.
4. Recargar Jira o DevOps.

Horas Enta se conecta a `api.argentinadatos.com` para bajar el calendario de feriados. Ese dominio está declarado en el script, así que Violentmonkey lo permite sin preguntar. No se envía ningún dato de Jira.

Las actualizaciones llegan solas: Violentmonkey revisa el repo periódicamente. Para traerlas en el momento: en el panel de Violentmonkey, botón de **actualizar** (las flechas en círculo, al lado de +).

## Horas Enta (Jira)

Control mensual de las horas que cargan las personas del equipo en cualquier ticket del proyecto SCA.

- Horas del equipo, objetivo interno (días hábiles × 8 h por persona), cumplimiento y saldo contra las 320 h planificadas.
- Horas por persona contra su objetivo. Quien carga horas fuera del equipo aparece aparte y no suma al total.
- Detalle por persona y ticket, con cantidad de registros.
- Días sin trabajo del mes.
- **Informe del mes**, con los mismos bloques que el informe al cliente: esfuerzo y tickets cerrados por aplicación, horas según planificación (320 h por mes, con saldo mensual y acumulado), horas por tipo de ticket, horas por prioridad y tickets cerrados en el ejercicio (mayo a abril). Estos bloques cuentan solo las horas del equipo.

Cómo cuenta: busca los tickets con registros de trabajo en el mes y suma **cada registro** por su autor y por el **día trabajado** (no por el día de carga, ni por el Time Spent del ticket).

Se cuentan solo las horas de las personas de `CONFIG.equipo`, sin importar el Proveedor del ticket. Para que un ticket sea visible, tiene que tener **Nivel de seguridad = Proveedores**.

**Feriados.** Los feriados nacionales y los días no laborables puente se bajan de [ArgentinaDatos](https://api.argentinadatos.com/v1/feriados/2026), que replica el calendario oficial. Se guardan en Violentmonkey y se vuelven a pedir cada 7 días. En el bloque `CONFIG`, al principio del script:

- `diasExtra`: días que el cliente no trabaja y no están en el calendario nacional (por ejemplo, 24/12 y 31/12).
- `diasQueSeTrabajan`: días del calendario nacional que el cliente sí trabaja.
- `equipo`: las personas del equipo, con su nombre tal como aparece en Jira. Su identificador de Jira se obtiene solo la primera vez y queda guardado en Violentmonkey.
- `planificacion`: desde qué mes se compara contra las 320 h, y los meses con horas fijas (septiembre de 2026, que salió del campo Esfuerzo Analista).
- `aplicaciones`: el nombre de cada objeto del campo Aplicaciones. Un id que no esté en la lista aparece como «Aplicación N».

## Tablero Soporte SGO (Azure DevOps)

Tablero por columnas (Triage, New, In Progress, Code Review, Commiteados, Bloqueados, Aprobados y En Master), con filtros y actualización automática cada 5 minutos mientras está abierto.

Las queries (WIQL) están escritas en el script, en `CONFIG.queries`: no depende de queries guardadas en la cuenta de nadie, y cada persona las corre con su propia sesión de DevOps. El título de cada columna abre esa query en DevOps.

**Cambiar una query:** editar su WIQL en `CONFIG.queries` y publicar una versión nueva. Para filtrar por personas, usar el nombre tal como aparece en DevOps (`'Nombre Apellido'`), sin el mail: el repo es público.

## Publicar una versión nueva

1. Editar el script.
2. Subir el número de `@version` en el encabezado. Sin ese cambio, Violentmonkey no la toma como nueva.
3. Commit y push a `main`.

No cambiar `@namespace` ni `@name`: Violentmonkey los usa para reconocer el script, y si cambian lo instala como uno nuevo, duplicado.
