const { QueryTypes } = require('sequelize');
const { sequelize } = require('../../config/database');

async function reservarFolioServicio(sucursalId, tipoServicio, transaction) {
  const serie = tipoServicio === 'DELIVERY' ? 'DOM' : tipoServicio === 'LLEVAR' ? 'LLV' : 'SAL';
  const [{ ultimo }] = await sequelize.query(
    `INSERT INTO correlativos_servicio (sucursal_id, serie, ultimo)
     VALUES (:sucursalId, :serie, 1)
     ON CONFLICT (sucursal_id, serie) DO UPDATE SET ultimo = correlativos_servicio.ultimo + 1
     RETURNING ultimo`,
    { replacements: { sucursalId, serie }, type: QueryTypes.SELECT, transaction },
  );
  return `${serie}-${String(ultimo).padStart(6, '0')}`;
}

module.exports = { reservarFolioServicio };
