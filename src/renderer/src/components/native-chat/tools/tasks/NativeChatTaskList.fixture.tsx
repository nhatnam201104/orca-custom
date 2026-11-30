import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { nativeChatAppearanceStyle } from '../../appearance/native-chat-appearance-style'
import type { NativeChatTaskList as TaskList } from '../../../../../../shared/native-chat/input/task-lists/native-chat-task-list'
import { NativeChatTaskList } from './NativeChatTaskList'

function docked(list: TaskList) {
  return (
    <div
      className="native-chat-appearance bg-chat-canvas p-3"
      style={nativeChatAppearanceStyle({})}
    >
      <NativeChatTaskList list={list} presentation="composer" />
    </div>
  )
}

const phaseOneRunningList: TaskList = {
  tasks: [
    {
      content: 'Khởi tạo cấu trúc dự án và đọc tài liệu quy chuẩn',
      activeForm: 'Đang khởi tạo cấu trúc dự án và đọc tài liệu quy chuẩn',
      status: 'in_progress'
    },
    {
      content: 'Triển khai giao diện thanh dock hiển thị tiến độ theo từng phase',
      status: 'pending'
    },
    {
      content: 'Chụp ảnh kiểm chứng fixture trên hai giao diện sáng và tối',
      status: 'pending'
    },
    {
      content: 'Chạy kiểm tra định dạng, lint và typecheck toàn phần',
      status: 'pending'
    }
  ]
}

const phaseTwoRunningList: TaskList = {
  tasks: [
    {
      content: 'Phân tích yêu cầu giao diện thanh dock và đọc bộ quy chuẩn hệ thống',
      status: 'completed'
    },
    {
      content:
        'Cập nhật thanh dock hiển thị chỉ số phase hiện tại kèm tên bước đang thực hiện rất dài để kiểm tra cắt chữ',
      activeForm:
        'Đang cập nhật thanh dock hiển thị chỉ số phase hiện tại kèm tên bước đang thực hiện rất dài để kiểm tra cắt chữ',
      status: 'in_progress'
    },
    {
      content: 'Tạo bộ fixture minh họa đầy đủ các trạng thái thu gọn và mở rộng',
      status: 'pending'
    },
    {
      content: 'Kiểm chứng hiển thị trên nền sáng tối và chạy oxlint, typecheck',
      status: 'pending'
    }
  ]
}

const allCompletedList: TaskList = {
  tasks: [
    {
      content: 'Phân tích yêu cầu giao diện thanh dock và đọc bộ quy chuẩn hệ thống',
      status: 'completed'
    },
    {
      content: 'Cập nhật thanh dock hiển thị chỉ số phase hiện tại và tên phase',
      status: 'completed'
    },
    {
      content: 'Tạo bộ fixture minh họa đầy đủ các trạng thái thu gọn và mở rộng',
      status: 'completed'
    },
    {
      content: 'Kiểm chứng hiển thị trên nền sáng tối và chạy oxlint, typecheck',
      status: 'completed'
    }
  ]
}

export const composerPhaseOneRunning = defineFixture({
  width: 440,
  render: () => docked(phaseOneRunningList)
})

export const composerPhaseTwoRunning = defineFixture({
  width: 440,
  render: () => docked(phaseTwoRunningList)
})

export const composerPhaseTwoExpanded = defineFixture({
  width: 440,
  render: () => docked(phaseTwoRunningList),
  interact: (frame) => {
    frame.querySelector<HTMLButtonElement>('[data-slot="collapsible-trigger"]')?.click()
  }
})

export const composerAllCompleted = defineFixture({
  width: 440,
  render: () => docked(allCompletedList)
})
