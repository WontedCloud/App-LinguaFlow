# Recordatorios Locales de Express Lock Lesson

## Persistencia por usuario

La configuración de recordatorios se guarda en la base privada cifrada `linguaflow_user_<userId>` (migración `version: 4` de `USER_MIGRATIONS`, tabla `express_lock_config`):

- `reminders_enabled`: `0` o `1` (desactivado por defecto).
- `reminder_time`: formato `HH:MM` (por defecto `09:00`).
- `reminder_days_json`: arreglo de días `Weekday` de Capacitor (`1` = Domingo .. `7` = Sábado; por defecto `[2,3,4,5,6]`).
- `reminder_timezone`: última zona horaria IANA reconciliada.

## Identificadores estables y prevención de duplicados

- Cada día de la semana utiliza un identificador determinista en el rango `4101..4107` (`4100 + weekday`).
- Antes de programar, `ExpressReminderService.syncScheduleFromConfig()` cancela los IDs `4101..4107` existentes y programa únicamente los días activos.

## Reconciliación de ciclo de vida

`ExpressReminderService.reconcile(userId)` se ejecuta al iniciar la aplicación y al volver a primer plano (`appStateChange`):
- Si Express Lock o los recordatorios están desactivados, cancela `4101..4107`.
- Si el permiso fue revocado en ajustes del sistema, cancela los recordatorios pendientes.
- Si cambió la zona horaria del dispositivo o existe discrepancia con `getPending()`, reprograma limpiamente sin duplicar.
- Al cerrar sesión (`logout`), se cancelan los recordatorios programados de la cuenta saliente.
