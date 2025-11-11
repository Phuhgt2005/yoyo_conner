// ===============================
// 🚀 YOYO CONNER SERVER (đa thiết bị)
// ===============================
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');
const mongoose = require('mongoose');
const os = require('os');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

// --- 🔹 1. Kết nối MongoDB ---
const MONGODB_URI = 'mongodb+srv://Duy:conner12345@cluster0.z6nn3qh.mongodb.net/?appName=Cluster0';
mongoose.connect(MONGODB_URI)
  .then(() => console.log('✅ Kết nối MongoDB thành công!'))
  .catch(err => console.error('❌ Lỗi kết nối DB:', err.message));

// --- 🔹 2. Schema ---
const itemSchema = new mongoose.Schema({
  name: String,
  price: Number,
  qty: Number,
  options: String
}, { _id: false });

const orderSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  items: [itemSchema],
  total: Number,
  tableName: { type: String, default: 'Mang đi' },
  status: { type: String, default: 'Đang làm' },
  paymentMethod: { type: String, default: null },
  timestamp: { type: Date, default: Date.now }
});
const Order = mongoose.model('Order', orderSchema);

// --- 🔹 3. Middleware ---
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public'), { index: false }));
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'menu.html'));
});

// --- 🔹 4. Sinh mã hóa đơn ---
async function getNextOrderId() {
  const lastOrder = await Order.findOne().sort({ id: -1 });
  if (!lastOrder) return 'HD001';
  const lastNumber = parseInt(lastOrder.id.replace('HD', '')) || 0;
  return 'HD' + String(lastNumber + 1).padStart(3, '0');
}

// --- 🔹 5. API: lấy danh sách bill ---
app.get('/orders', async (req, res) => {
  try {
    const orders = await Order.find({ tableName: { $not: /Bổ sung/ } }).sort({ timestamp: -1 });
    res.json(orders.map(order => ({
      ...order._doc,
      displayTime: new Date(order.timestamp).toLocaleTimeString('vi-VN', {
        hour: '2-digit', minute: '2-digit', second: '2-digit'
      })
    })));
  } catch {
    res.status(500).json({ message: 'Lỗi lấy đơn hàng' });
  }
});

// --- 🔹 6. Tạo bill mới ---
app.post('/orders', async (req, res) => {
  try {
    const orderId = await getNextOrderId();
    const items = req.body.items || [];
    const total = items.reduce((s, it) => s + it.price * it.qty, 0);

    // 🧠 Xử lý lượt bàn (để không gộp bill cũ đã thanh toán)
    let tableName = req.body.tableName || 'Mang đi';

    // ⛔ Nếu là bill bổ sung thì giữ nguyên tên, không tạo lượt mới
    if (!tableName.includes('– Bổ sung')) {
      // 🔹 Tìm xem bàn này đã có bill ĐÃ THANH TOÁN chưa
      const paidBills = await Order.find({
        tableName: new RegExp(`^${tableName}(\\s*\\(Lượt\\s*\\d+\\))?$`, 'i'),
        status: 'Đã thanh toán'
      });

      // Nếu có thì tạo phiên mới (Lượt 2, Lượt 3, ...)
      if (paidBills.length > 0) {
        tableName = `${tableName} (Lượt ${paidBills.length + 1})`;
      }
    }

    const newOrder = new Order({
      id: orderId,
      items,
      total,
      tableName
    });
    await newOrder.save();

    const formatted = {
      ...newOrder._doc,
      displayTime: new Date(newOrder.timestamp).toLocaleTimeString('vi-VN', {
        hour: '2-digit', minute: '2-digit', second: '2-digit'
      })
    };

    io.emit('new order', formatted);
    res.status(201).json({ message: 'Đã tạo đơn hàng', order: formatted });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Lỗi tạo đơn hàng' });
  }
});
// --- 🔹 7. Cập nhật trạng thái (hỗ trợ gộp bill bổ sung + realtime đến mọi client) ---
app.put('/orders/:id/status', async (req, res) => {
  const { id } = req.params;
  const { status, paymentMethod } = req.body;

  try {
    const order = await Order.findOne({ id });
    if (!order) return res.status(404).json({ message: 'Không tìm thấy đơn hàng' });

    // Nếu là bill bổ sung
    if (order.tableName.includes('– Bổ sung')) {
      const mainTable = order.tableName.replace('– Bổ sung', '').trim();

      // 🔍 Tìm bill chính trùng hẳn theo tên bàn, KHÔNG dùng regex mơ hồ
const mainOrder = await Order.findOne({
  $or: [
    { tableName: mainTable },
    { tableName: `${mainTable} (Lượt 1)` },
    { tableName: `${mainTable} (Lượt 2)` },
    { tableName: `${mainTable} (Lượt 3)` },
  ],
  status: { $in: ['Đang làm', 'Hoàn thành'] }
});



      if (!mainOrder) {
        return res.status(404).json({ message: 'Không tìm thấy bill chính để gộp.' });
      }

      // Nếu main đang làm
      if (mainOrder.status === 'Đang làm') {
        order.status = status;
        if (paymentMethod) order.paymentMethod = paymentMethod;
        await order.save();

        const formattedSupp = {
          ...order._doc,
          displayTime: new Date(order.timestamp).toLocaleTimeString('vi-VN', {
            hour: '2-digit', minute: '2-digit', second: '2-digit'
          })
        };

        io.emit('order update', formattedSupp);
        return res.json({ message: 'Bill chính đang làm — giữ bổ sung riêng, chưa gộp.', order });
      }

      // Nếu main đã thanh toán -> không cho gộp
      if (mainOrder.status === 'Đã thanh toán') {
        return res.status(400).json({ message: 'Bill chính đã thanh toán, không thể gộp bổ sung.' });
      }

      // --- Gộp supplement vào mainOrder
      order.items.forEach(newItem => {
        const exists = mainOrder.items.find(it =>
          it.name === newItem.name && (it.options || '') === (newItem.options || '')
        );
        if (exists) exists.qty += newItem.qty;
        else mainOrder.items.push(newItem);
      });

      // Gom món trùng
      const merged = [];
      mainOrder.items.forEach(it => {
        const ex = merged.find(x =>
          x.name === it.name && (x.options || '') === (it.options || '')
        );
        if (ex) ex.qty += it.qty;
        else merged.push({ ...it });
      });
      mainOrder.items = merged;

      mainOrder.total = mainOrder.items.reduce((s, it) => s + (it.price || 0) * (it.qty || 0), 0);
      if (status === 'Hoàn thành') mainOrder.status = 'Hoàn thành';
      if (paymentMethod) mainOrder.paymentMethod = paymentMethod;
      mainOrder.timestamp = new Date();
      await mainOrder.save();

      await Order.deleteOne({ id }); // xóa supplement

      const formattedMain = {
        ...mainOrder._doc,
        displayTime: new Date(mainOrder.timestamp).toLocaleTimeString('vi-VN', {
          hour: '2-digit', minute: '2-digit', second: '2-digit'
        })
      };

      io.emit('order update', formattedMain);
      io.emit('order deleted', { id });

      return res.json({ message: 'Đã gộp bổ sung vào bill chính', order: mainOrder });
    }

    // 🧾 Nếu là bill chính bình thường
    order.status = status;
    if (paymentMethod) order.paymentMethod = paymentMethod;
    order.timestamp = new Date();
    await order.save();

    const formatted = {
      ...order._doc,
      displayTime: new Date(order.timestamp).toLocaleTimeString('vi-VN', {
        hour: '2-digit', minute: '2-digit', second: '2-digit'
      })
    };

    // ⚡ PHÁT REALTIME CHO MỌI CLIENT (bếp + thu ngân)
    io.emit('order update', formatted);

    return res.json({ message: 'Cập nhật trạng thái thành công', order });
  } catch (err) {
    console.error('Lỗi cập nhật trạng thái:', err);
    return res.status(500).json({ message: 'Lỗi cập nhật trạng thái' });
  }
});
// --- 🔹 8. Bổ sung món (chuẩn: tái sử dụng supplement nếu có, hoặc tạo mới) ---
app.post('/orders/add-items/:tableName', async (req, res) => {
  const inputName = req.params.tableName.trim();
  const newItems = req.body.items || [];

  try {
    // Tìm mainOrder (khớp cả "Bàn X" hoặc "Bàn X (Lượt n)")
    const mainOrder = await Order.findOne({
      tableName: new RegExp(`^${inputName}(\\s*\\(Lượt\\s*\\d+\\))?$`, 'i'),
      status: { $ne: 'Đã thanh toán' }
    });

    if (!mainOrder) {
      return res.status(404).json({ message: `Không tìm thấy bill đang mở cho ${inputName}` });
    }

    // Nếu main đang làm -> chúng ta sẽ tạo hoặc cập nhật supplement (không tạo duplicate)
    if (mainOrder.status === 'Đang làm') {
      const supplementName = `${mainOrder.tableName} – Bổ sung`;

      // Kiểm tra đã có supplement mở cho mainOrder chưa
      let supplement = await Order.findOne({
        tableName: supplementName,
        status: { $ne: 'Đã thanh toán' }
      });

      if (supplement) {
        // Nếu đã tồn tại supplement mở -> gộp món vào supplement hiện tại
        supplement.items.push(...newItems);

        // gom món trùng trong supplement
        const mergedSupp = [];
        supplement.items.forEach(it => {
          const ex = mergedSupp.find(x => x.name === it.name && (x.options || '') === (it.options || ''));
          if (ex) ex.qty += it.qty;
          else mergedSupp.push({ ...it });
        });
        supplement.items = mergedSupp;
        supplement.total = supplement.items.reduce((s, it) => s + (it.price || 0) * (it.qty || 0), 0);
        supplement.timestamp = new Date();
        await supplement.save();

        const formatted = {
          ...supplement._doc,
          displayTime: new Date(supplement.timestamp).toLocaleTimeString('vi-VN', {
            hour: '2-digit', minute: '2-digit', second: '2-digit'
          })
        };

        io.emit('order update', formatted);
        io.emit('order supplement', {
          tableName: mainOrder.tableName,
          newItems,
          displayTime: formatted.displayTime
        });

        return res.json({ message: `Đã cập nhật bill bổ sung cho ${mainOrder.tableName}`, order: formatted });
      } else {
        // Không có supplement mở -> tạo mới
        const supplementId = 'BS' + Date.now();
        const supplementOrder = new Order({
          id: supplementId,
          items: newItems,
          total: newItems.reduce((s, it) => s + it.price * it.qty, 0),
          tableName: supplementName,
          status: 'Đang làm'
        });

        await supplementOrder.save();

        const formatted = {
          ...supplementOrder._doc,
          displayTime: new Date(supplementOrder.timestamp).toLocaleTimeString('vi-VN', {
            hour: '2-digit', minute: '2-digit', second: '2-digit'
          })
        };

        io.emit('new order', formatted);
        io.emit('order supplement', {
          tableName: mainOrder.tableName,
          newItems,
          displayTime: formatted.displayTime
        });

        return res.json({ message: `Đã tạo bill bổ sung cho ${mainOrder.tableName}`, order: formatted });
      }
    }

    // Nếu main đã Hoàn thành -> gộp thẳng vào mainOrder
    mainOrder.items.push(...newItems);

    // Gom món trùng
    const merged = [];
    mainOrder.items.forEach(it => {
      const exist = merged.find(x => x.name === it.name && (x.options || '') === (it.options || ''));
      if (exist) exist.qty += it.qty;
      else merged.push({ ...it });
    });
    mainOrder.items = merged;

    mainOrder.total = mainOrder.items.reduce((s, it) => s + it.price * it.qty, 0);
    mainOrder.timestamp = new Date();
    await mainOrder.save();

    const formatted = {
      ...mainOrder._doc,
      displayTime: new Date(mainOrder.timestamp).toLocaleTimeString('vi-VN', {
        hour: '2-digit', minute: '2-digit', second: '2-digit'
      })
    };

    io.emit('order update', formatted);
    return res.json({ message: `Đã gộp món mới vào ${mainOrder.tableName}`, order: formatted });
  } catch (error) {
    console.error('❌ Lỗi khi bổ sung bill:', error);
    res.status(500).json({ message: 'Lỗi khi bổ sung bill' });
  }
});
// --- 🔹 9. Xóa đơn ---
app.delete('/orders/:id', async (req, res) => {
  const id = req.params.id;
  try {
    const deleted = await Order.findOneAndDelete({ id });
    if (!deleted) return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng' });
    io.emit('order deleted', { id });
    res.json({ success: true, message: 'Đã xóa đơn hàng' });
  } catch (error) {
    console.error('Lỗi khi xóa đơn:', error);
    res.status(500).json({ success: false, message: 'Lỗi khi xóa đơn' });
  }
});
// --- 🔹 9.1. Xóa món trong bill (theo chỉ mục món) ---
app.delete('/orders/:id/items/:index', async (req, res) => {
  try {
    const { id, index } = req.params;
    const order = await Order.findOne({ id });
    if (!order) return res.status(404).json({ message: 'Không tìm thấy đơn hàng' });

    // Kiểm tra chỉ mục hợp lệ
    const idx = parseInt(index);
    if (isNaN(idx) || idx < 0 || idx >= order.items.length) {
      return res.status(400).json({ message: 'Chỉ mục món không hợp lệ' });
    }

    // Xóa món
    order.items.splice(idx, 1);
    order.total = order.items.reduce((s, it) => s + (it.price || 0) * (it.qty || 0), 0);
    await order.save();

    // Gửi realtime tới mọi client
    const formatted = {
      ...order._doc,
      displayTime: new Date(order.timestamp).toLocaleTimeString('vi-VN', {
        hour: '2-digit', minute: '2-digit', second: '2-digit'
      })
    };
    io.emit('order update', formatted);

    res.json({ message: '✅ Đã xóa món khỏi đơn', order });
  } catch (error) {
    console.error('❌ Lỗi khi xóa món:', error);
    res.status(500).json({ message: 'Lỗi khi xóa món' });
  }
});

// --- 🔹 10. Tổng doanh thu ---
app.get('/total-all-orders', async (req, res) => {
  try {
    const result = await Order.aggregate([{ $group: { _id: null, totalAllOrders: { $sum: '$total' } } }]);
    res.json({ totalAllOrders: result[0]?.totalAllOrders || 0 });
  } catch {
    res.status(500).json({ message: 'Lỗi tính tổng tiền' });
  }
});

// --- 🔹 11. Socket.IO ---
io.on('connection', socket => console.log('✅ Client kết nối:', socket.id));

// --- 🔹 12. Hàm lấy IP LAN ---
function getLocalIP() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return 'localhost';
}

// --- 🔹 13. Chạy server ---
const PORT = 3000;
const localIP = getLocalIP();
server.listen(PORT, '0.0.0.0', () => {
  console.log(`
=========================================================
✅ YOYO CONNER SERVER ĐÃ KHỞI ĐỘNG!
🖥️ Local:      http://localhost:${PORT}
📱 LAN (máy khác): http://${localIP}:${PORT}
---------------------------------------------------------
🛒 Nhập Bill (POS):   /index.html
💳 Thu Ngân:          /cashier.html
🍳 Bếp:               /display.html
=========================================================
  `);
});
