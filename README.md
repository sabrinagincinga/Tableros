# Tableros de soporte Capsa

Scripts de [Tampermonkey](https://www.tampermonkey.net/) para la célula de soporte Enta en Capsa. Cada uno agrega un tablero adentro de la herramienta que ya usamos y lee los datos **con tu propia sesión**: no usa tokens, no guarda datos en ningún servidor y cada una ve lo que su usuario tiene permitido ver.

| Tablero | Dónde aparece | Instalar |
|---|---|---|
| **Horas Enta** | Jira de Capsa (`grupocapsa.atlassian.net`): botón «⏱ Horas Enta», abajo a la izquierda | [horas-enta.user.js](https://raw.githubusercontent.com/sabrinagincinga/Tableros/main/horas-enta.user.js) |
| **Tablero Soporte SGO** | Azure DevOps de Capsa: botón «Tablero», o Alt+Shift+T | [tablero-soporte-sgo.user.js](https://raw.githubusercontent.com/sabrinagincinga/Tableros/main/tablero-soporte-sgo.user.js) |

## Instalación

1. Instalar la extensión **Tampermonkey** en el navegador (Chrome, Edge, Brave o Firefox).
2. En Chrome, Edge o Brave: en los detalles de la extensión, activar **«Permitir scripts de usuario»** (en versiones anteriores, el **modo desarrollador** de la página de extensiones). Sin eso, los scripts no corren.
3. Abrir el link de **Instalar** de la tabla y tocar **Instalar** en la pantalla de Tampermonkey.
4. Recargar Jira o DevOps.

Horas Enta se conecta a `api.argentinadatos.com` para bajar el calendario de feriados. Ese dominio está declarado en el script, así que Tampermonkey lo permite sin preguntar: en la pantalla de instalación solo aparece listado.

Las actualizaciones llegan solas: Tampermonkey revisa el repo periódicamente. Para traerlas en el momento: ícono de Tampermonkey → **Buscar actualizaciones de scripts**.

## Horas Enta (Jira)

Control mensual de las horas que carga el equipo en los tickets SCA con proveedor Enta Consulting.

- Horas del equipo, objetivo interno (días hábiles × 8 h por persona), cumplimiento y saldo contra las 320 h planificadas.
- Horas por persona contra su objetivo. Quien carga horas fuera del equipo aparece aparte y no suma al total.
- Detalle por persona y ticket, con cantidad de registros.
- Días sin trabajo del mes.

Cómo cuenta: busca los tickets con registros de trabajo en el mes y suma **cada registro** por su autor y por el **día trabajado** (no por el día de carga, ni por el Time Spent del ticket).

Para que un ticket aparezca: **Proveedor = Enta Consulting** y **Nivel de seguridad = Proveedores**.

**Feriados.** Los feriados nacionales y los días no laborables puente se bajan de [ArgentinaDatos](https://api.argentinadatos.com/v1/feriados/2026), que replica el calendario oficial. Se guardan en Tampermonkey y se vuelven a pedir cada 7 días. En el bloque `CONFIG`, al principio del script:

- `diasExtra`: días que el cliente no trabaja y no están en el calendario nacional (por ejemplo, 24/12 y 31/12).
- `diasQueSeTrabajan`: días del calendario nacional que el cliente sí trabaja.
- `equipo`: las personas con objetivo, con su nombre tal como aparece en Jira.

## Tablero Soporte SGO (Azure DevOps)

Tablero por columnas armado a partir de las queries de la carpeta **My Queries/Soporte** del proyecto SGO, con filtros y actualización automática cada 5 minutos mientras está abierto.

Requisito: cada persona necesita esas queries en **su propia** carpeta My Queries/Soporte, con los mismos nombres que figuran en `CONFIG.columnas` (Triage, Pendientes, Pendientes migración, Commiteados, Bloqueados, Aprobados, En Master).

## Publicar una versión nueva

1. Editar el script.
2. Subir el número de `@version` en el encabezado. Sin ese cambio, Tampermonkey no la toma como nueva.
3. Commit y push a `main`.

No cambiar `@namespace` ni `@name`: Tampermonkey los usa para reconocer el script, y si cambian lo instala como uno nuevo, duplicado.
