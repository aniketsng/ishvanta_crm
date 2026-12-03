const fs = require('node:fs/promises');
const path = require('node:path');
const ExcelJS = require('exceljs');
const crypto = require('node:crypto');

const clientColumns = [
    { key: 'id', header: 'ID', width: 26 },
    { key: 'name', header: 'Name', width: 24 },
    { key: 'company', header: 'Company', width: 28 },
    { key: 'email', header: 'Email', width: 30 },
    { key: 'phone', header: 'Phone', width: 18 },
    { key: 'stage', header: 'Stage', width: 16 },
    { key: 'value', header: 'Deal value', width: 16 },
    { key: 'owner', header: 'Employee / advisor', width: 24 },
    { key: 'nextStep', header: 'Next step', width: 28 },
    { key: 'dueDate', header: 'Follow-up date', width: 18 },
    { key: 'createdAt', header: 'Created date', width: 18 },
    { key: 'services', header: 'Service lines', width: 36 },
    { key: 'clientType', header: 'Client profile', width: 24 },
    { key: 'portfolioValue', header: 'Tracked portfolio value', width: 24 },
    { key: 'renewalDate', header: 'Insurance renewal', width: 20 },
    { key: 'source', header: 'Lead source', width: 24 },
    { key: 'callStatus', header: 'Call status', width: 24 },
    { key: 'clientCode', header: 'Client code', width: 18 }
];

const sheets = {
  Clients: clientColumns,
  Pipeline: clientColumns,
  'Cold Calls': clientColumns,
  Activity: [
    { key: 'id', header: 'ID', width: 26 },
    { key: 'contactId', header: 'Contact ID', width: 26 },
    { key: 'text', header: 'Activity', width: 64 },
    { key: 'date', header: 'Date', width: 18 }
  ]
};

function toExcelDate(value) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

function fromExcelDate(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? '');
}

function isDateKey(key) {
  return key === 'date' || key.endsWith('At') || key === 'dueDate' || key === 'renewalDate';
}

function isValueKey(key) {
  return key === 'value' || key === 'portfolioValue';
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === '"') {
      if (quoted && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === ',' && !quoted) {
      row.push(field);
      field = '';
    } else if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && source[index + 1] === '\n') index += 1;
      row.push(field);
      if (row.some((value) => String(value).trim())) rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }
  row.push(field);
  if (row.some((value) => String(value).trim())) rows.push(row);
  return rows;
}

function cellValue(value, key) {
  if (value && typeof value === 'object') {
    if (value instanceof Date) return isDateKey(key) ? fromExcelDate(value) : value.toISOString();
    if (value.text != null) return value.text;
    if (value.result != null) return value.result;
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('');
  }
  if (isDateKey(key) && value != null) return fromExcelDate(value);
  return value ?? '';
}

class RecordsStore {
  constructor(dataDirectory) {
    this.dataDirectory = dataDirectory;
    this.workbookFile = path.join(dataDirectory, 'Goodwork CRM.xlsx');
    this.legacyFile = path.join(dataDirectory, 'records.json');
    this.saveQueue = Promise.resolve();
  }

  async load() {
    try {
      await fs.access(this.workbookFile);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return this.loadLegacyRecords();
    }

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(this.workbookFile);
    const clientSheet = workbook.getWorksheet('Clients') || workbook.getWorksheet('Contacts');
    return {
      contacts: clientSheet ? this.readSheet(workbook, clientSheet.name) : [],
      activities: this.readSheet(workbook, 'Activity')
    };
  }

  async loadLegacyRecords() {
    let legacyRecords;
    try {
      legacyRecords = JSON.parse(await fs.readFile(this.legacyFile, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }

    await this.save(legacyRecords);
    return legacyRecords;
  }

  readSheet(workbook, sheetName) {
    const worksheet = workbook.getWorksheet(sheetName);
    if (!worksheet) return [];

    const columns = sheets[sheetName] || (sheetName === 'Contacts' ? clientColumns : null);
    if (!columns) return [];
    const records = [];
    worksheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const record = {};
      columns.forEach((column, index) => {
        record[column.key] = cellValue(row.getCell(index + 1).value, column.key);
      });
      if (sheetName === 'Clients' || sheetName === 'Contacts') {
        record.value = Number(record.value || 0);
        record.portfolioValue = Number(record.portfolioValue || 0);
        record.services = String(record.services || '').split(',').map((service) => service.trim()).filter(Boolean);
      }
      records.push(record);
    });
    return records;
  }

  save(records) {
    if (!records || !Array.isArray(records.contacts) || !Array.isArray(records.activities)) {
      return Promise.reject(new Error('Invalid CRM records'));
    }
    const operation = this.saveQueue.catch(() => {}).then(() => this.writeWorkbook(records));
    this.saveQueue = operation;
    return operation;
  }

  async writeWorkbook(records) {
    await fs.mkdir(this.dataDirectory, { recursive: true });
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'AnGH - Ishvanta Digi Services';
    workbook.created = new Date();

    for (const [sheetName, columns] of Object.entries(sheets)) {
      const worksheet = workbook.addWorksheet(sheetName);
      worksheet.columns = columns.map(({ key, header, width }) => ({ key, header, width }));
      worksheet.views = [{ state: 'frozen', ySplit: 1 }];
      worksheet.autoFilter = { from: 'A1', to: `${String.fromCharCode(64 + columns.length)}1` };
      worksheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      worksheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF21372F' } };
      const entries = sheetName === 'Activity'
        ? records.activities
        : sheetName === 'Cold Calls'
          ? records.contacts.filter((contact) => contact.clientType === 'Prospect')
          : records.contacts;

      for (const entry of entries) {
        const row = {};
        for (const { key } of columns) {
          row[key] = isValueKey(key) ? Number(entry[key] || 0) : (isDateKey(key) ? toExcelDate(entry[key]) : (Array.isArray(entry[key]) ? entry[key].join(', ') : entry[key] ?? ''));
        }
        worksheet.addRow(row);
      }

      for (const { key } of columns) {
        if (isValueKey(key)) worksheet.getColumn(key).numFmt = '₹#,##0';
        if (isDateKey(key)) worksheet.getColumn(key).numFmt = 'yyyy-mm-dd';
      }
    }

    const temporaryFile = `${this.workbookFile}.tmp`;
    await workbook.xlsx.writeFile(temporaryFile);
    await fs.rename(temporaryFile, this.workbookFile);
  }

  async importExcel(filePath) {
    const extension = path.extname(filePath).toLowerCase();
    let importedContacts = [];
    let importedActivities = [];

    if (extension === '.xlsx') {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.readFile(filePath);
      const contactSheet = ['Clients', 'Client', 'Contacts', 'Pipeline', 'Cold Calls', 'Cold Call']
        .map((name) => workbook.getWorksheet(name))
        .find(Boolean);
      if (contactSheet) {
        importedContacts = this.readImportSheet(workbook, contactSheet.name, 'Clients');
      }
      const activitySheet = workbook.getWorksheet('Activity') || workbook.getWorksheet('Activities');
      if (activitySheet) {
        importedActivities = this.readImportSheet(workbook, activitySheet.name, 'Activity');
      }
    } else if (extension === '.csv') {
      const rows = parseCsv(await fs.readFile(filePath, 'utf8'));
      if (rows.length > 1) {
        importedContacts = this.readImportRows(rows, 'Clients');
      }
    } else {
      throw new Error('Choose an .xlsx or .csv file');
    }

    await this.saveQueue;
    const existing = await this.load();
    const contacts = existing?.contacts || [];
    const activities = existing?.activities || [];
    const contactById = new Map(contacts.map((contact) => [String(contact.id || ''), contact]));
    const contactByCode = new Map(contacts.map((contact) => [String(contact.clientCode || '').trim(), contact]));
    const mergedContacts = [...contacts];
    const importedContactIds = new Map();
    let importedContactCount = 0;

    const usedCodes = new Set(mergedContacts.map((contact) => String(contact.clientCode || '').trim()).filter(Boolean));
    let sequence = 1;

    for (const incoming of importedContacts) {
      if (!incoming.name) continue;
      const code = String(incoming.clientCode || '').trim();
      let existingContact = (incoming.id && contactById.get(String(incoming.id)))
        || (code && contactByCode.get(code));

      if (existingContact) {
        if (incoming.id) importedContactIds.set(String(incoming.id), existingContact);
        importedContactCount += 1;
        for (const [key, value] of Object.entries(incoming)) {
          if (key === 'id' || value === '' || value == null) continue;
          existingContact[key] = value;
        }
        existingContact.services = Array.isArray(existingContact.services)
          ? existingContact.services
          : String(existingContact.services || '').split(',').map((service) => service.trim()).filter(Boolean);
        existingContact.value = Number(existingContact.value || 0);
        existingContact.portfolioValue = Number(existingContact.portfolioValue || 0);
        continue;
      }

      let clientCode = code;
      if (!clientCode) {
        do {
          clientCode = `ANGH-${String(sequence).padStart(6, '0')}`;
          sequence += 1;
        } while (usedCodes.has(clientCode));
      } else if (usedCodes.has(clientCode)) {
        clientCode = '';
      }
      if (!clientCode) {
        do {
          clientCode = `ANGH-${String(sequence).padStart(6, '0')}`;
          sequence += 1;
        } while (usedCodes.has(clientCode));
      }

      const contact = {
        ...incoming,
        id: incoming.id || `c-${crypto.randomUUID()}`,
        clientCode,
        name: String(incoming.name).trim(),
        services: Array.isArray(incoming.services)
          ? incoming.services
          : String(incoming.services || '').split(',').map((service) => service.trim()).filter(Boolean),
        value: Number(incoming.value || 0),
        portfolioValue: Number(incoming.portfolioValue || 0),
        createdAt: incoming.createdAt || new Date().toISOString().slice(0, 10)
      };
      usedCodes.add(clientCode);
      importedContactCount += 1;
      mergedContacts.unshift(contact);
      if (incoming.id) contactById.set(String(incoming.id), contact);
      if (incoming.id) importedContactIds.set(String(incoming.id), contact);
      contactByCode.set(clientCode, contact);
    }

    let importedActivityCount = 0;
    const activityIds = new Set(activities.map((activity) => String(activity.id || '')));
    for (const incoming of importedActivities) {
      if (!incoming.contactId && !incoming.text) continue;
      if (incoming.id && activityIds.has(String(incoming.id))) continue;
      const linkedContact = importedContactIds.get(String(incoming.contactId || ''))
        || contactById.get(String(incoming.contactId || ''));
      if (!linkedContact) continue;
      const activity = {
        id: incoming.id || `a-${crypto.randomUUID()}`,
        contactId: linkedContact.id,
        text: String(incoming.text || ''),
        date: fromExcelDate(incoming.date)
      };
      if (!activity.text) continue;
      activities.unshift(activity);
      activityIds.add(String(activity.id));
      importedActivityCount += 1;
    }

    await this.save({ contacts: mergedContacts, activities });
    return { importedContacts: importedContactCount, importedActivities: importedActivityCount };
  }

  readImportSheet(workbook, sheetName, kind) {
    const worksheet = workbook.getWorksheet(sheetName);
    if (!worksheet) return [];
    const columns = sheets[kind];
    const headerRow = worksheet.getRow(1);
    const headers = [];
    for (let index = 1; index <= worksheet.columnCount; index += 1) {
      headers.push(String(headerRow.getCell(index).value ?? '').trim());
    }
    const rows = [];
    const headerMap = new Map(columns.flatMap((column) => [[column.header, column], [column.key, column]]));
    worksheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const record = {};
      headers.forEach((header, index) => {
        const column = headerMap.get(header);
        if (column) record[column.key] = cellValue(row.getCell(index + 1).value, column.key);
      });
      if (Object.values(record).some((value) => value !== '' && value != null)) rows.push(record);
    });
    return rows;
  }

  readImportRows(rows, kind) {
    const columns = sheets[kind];
    const headerMap = new Map(columns.flatMap((column) => [[column.header, column], [column.key, column]]));
    const records = [];
    rows.slice(1).forEach((row) => {
      const record = {};
      rows[0].forEach((header, index) => {
        const column = headerMap.get(String(header).trim());
        if (column) record[column.key] = cellValue(row[index], column.key);
      });
      if (Object.values(record).some((value) => value !== '' && value != null)) records.push(record);
    });
    return records;
  }

  async exportCustom(directory, options) {
    if (!options || !Array.isArray(options.columns) || options.columns.length === 0) {
      throw new Error('Select at least one export column');
    }
    if (typeof options.owner !== 'string' || typeof options.stage !== 'string') {
      throw new Error('Invalid custom export filters');
    }

    const columnMap = new Map(sheets.Clients.map((column) => [column.key, column]));
    const selectedColumns = [...new Set(options.columns)].map((key) => {
      const column = columnMap.get(key);
      if (!column) throw new Error(`Unknown export column: ${key}`);
      return column;
    });
    await this.saveQueue;
    const records = await this.load();
    const contacts = records?.contacts || [];
    const filteredContacts = contacts.filter((contact) =>
      (options.owner === 'all' || (contact.owner || 'Unassigned') === options.owner) &&
      (options.stage === 'all' || contact.stage === options.stage)
    );
    if (filteredContacts.length === 0) return { count: 0, files: [] };

    await fs.mkdir(directory, { recursive: true });
    const fileBase = `AnGH-custom-export-${Date.now()}`;
    const xlsxPath = path.join(directory, `${fileBase}.xlsx`);
    const csvPath = path.join(directory, `${fileBase}.csv`);
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'AnGH - Ishvanta Digi Services';
    const worksheet = workbook.addWorksheet('Clients');
    worksheet.columns = selectedColumns.map(({ key, header, width }) => ({ key, header, width }));
    worksheet.views = [{ state: 'frozen', ySplit: 1 }];
    worksheet.autoFilter = {
      from: 'A1',
      to: `${String.fromCharCode(64 + selectedColumns.length)}1`
    };
    worksheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    worksheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF3B4045' } };

    for (const contact of filteredContacts) {
      const row = {};
      for (const { key } of selectedColumns) {
        row[key] = isValueKey(key)
          ? Number(contact[key] || 0)
          : isDateKey(key)
            ? toExcelDate(contact[key])
            : Array.isArray(contact[key])
              ? contact[key].join(', ')
              : contact[key] ?? '';
      }
      worksheet.addRow(row);
    }

    for (const { key } of selectedColumns) {
      if (isValueKey(key)) worksheet.getColumn(key).numFmt = '₹#,##0';
      if (isDateKey(key)) worksheet.getColumn(key).numFmt = 'yyyy-mm-dd';
    }
    await workbook.xlsx.writeFile(xlsxPath);

    const csvRows = [
      selectedColumns.map(({ header }) => csvCell(header)).join(','),
      ...filteredContacts.map((contact) => selectedColumns.map(({ key }) => {
        const value = Array.isArray(contact[key]) ? contact[key].join(', ') : contact[key] ?? '';
        return csvCell(isDateKey(key) && value ? fromExcelDate(value) : value);
      }).join(','))
    ];
    await fs.writeFile(csvPath, `\uFEFF${csvRows.join('\r\n')}`, 'utf8');
    return { count: filteredContacts.length, files: [xlsxPath, csvPath] };
  }
}

function csvCell(value) {
  const text = String(value ?? '');
  const safeText = /^[\t\r\n ]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replace(/"/g, '""')}"`;
}

module.exports = { RecordsStore };